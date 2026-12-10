import { createHmac, randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db, rateLimit, transaction } from '../../../lib/storage';
import { decryptSecret, equal, hash, passwordHash, totp } from '../../../lib/crypto.mjs';
import { type Actor, Failure, idempotent, scoreRisk } from '../../../lib/payments';

import { syntheticOverview } from '../../../lib/synthetic.mjs';

export const runtime = 'nodejs';
const cookieName = 'payshield_session';
const lifetime = 8 * 60 * 60;
const cookieOptions = { httpOnly: true, secure: process.env.COOKIE_SECURE !== 'false', sameSite: 'strict' as const, path: '/' };
const uuid = z.uuid();
const loginSchema = z.strictObject({ email: z.email().max(254).transform(value => value.toLowerCase()), password: z.string().min(1).max(128), code: z.string().regex(/^\d{6}$/) });
const paymentSchema = z.strictObject({ merchantId: uuid, amount: z.number().int().min(1).max(10000000), reference: z.string().trim().min(1).max(80) });
const webhookSchema = z.strictObject({ id: uuid, paymentId: uuid, type: z.literal('payment.observed') });

function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function body(request: NextRequest) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new Failure(415, 'Expected application/json');
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!reader) throw new Failure(400, 'Request body required');
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > 8192) {
      await reader.cancel();
      throw new Failure(413, 'Request body is too large');
    }
    chunks.push(chunk.value);
  }
  return Buffer.concat(chunks);
}

function parse<T>(raw: Buffer, schema: z.ZodType<T>): T {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
  catch { throw new Failure(400, 'Invalid JSON'); }
  const result = schema.safeParse(value);
  if (!result.success) throw new Failure(400, 'Invalid request fields');
  return result.data;
}

async function actorFor(request: NextRequest): Promise<Actor> {
  const token = request.cookies.get(cookieName)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new Failure(401, 'Sign in to continue');
  const { rows: [actor] } = await db.query<Actor>(
    'SELECT u.id,u.role,u.email,u.display_name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()',
    [hash(token)]
  );
  if (!actor) throw new Failure(401, 'Sign in to continue');
  return actor;
}

async function signIn(request: NextRequest) {
  const input = parse(await body(request), loginSchema);
  if (!await rateLimit('login:global', 120, 60) || !await rateLimit('login:' + hash(input.email), 10, 300))
    throw new Failure(429, 'Too many sign-in attempts');
  const { rows: [user] } = await db.query('SELECT * FROM users WHERE email=$1', [input.email]);
  const candidate = await passwordHash(input.password, user?.password_hash.split(':')[0] ?? '00000000000000000000000000000000');
  if (!user || !equal(candidate, user.password_hash)) throw new Failure(401, 'Invalid credentials or verification code');
  const secret = decryptSecret(user.mfa_secret, user.email);
  const now = Math.floor(Date.now() / 30000);
  const step = [now, now - 1, now + 1].find(step => equal(totp(secret, step), input.code));
  if (step === undefined) throw new Failure(401, 'Invalid credentials or verification code');
  const token = randomBytes(32).toString('hex');
  await transaction(async client => {
    const result = await client.query('UPDATE users SET last_mfa_step=$1 WHERE id=$2 AND last_mfa_step<$1', [step, user.id]);
    if (!result.rowCount) throw new Failure(401, 'Invalid credentials or verification code');
    await client.query('DELETE FROM sessions WHERE user_id=$1 AND expires_at<=now()', [user.id]);
    const previous = request.cookies.get(cookieName)?.value;
    if (previous) await client.query('DELETE FROM sessions WHERE token_hash=$1', [hash(previous)]);
    await client.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '8 hours')", [hash(token), user.id]);
  });
  const response = reply({ signedIn: true });
  response.cookies.set(cookieName, token, { ...cookieOptions, maxAge: lifetime });
  return response;
}

async function overview(actor: Actor) {
  const scope = actor.role === 'admin' ? 'TRUE' : actor.role === 'merchant' ? 'p.merchant_id=$1' : 'p.customer_id=$1';
  const args = actor.role === 'admin' ? [] : [actor.id];
  const [list, stats, series, merchants] = await Promise.all([
    db.query(`SELECT p.id,p.amount,p.currency,p.reference,p.status,p.risk,p.reasons,p.created_at,m.display_name AS merchant
      FROM payments p JOIN users m ON m.id=p.merchant_id WHERE ${scope} ORDER BY p.created_at DESC,p.id DESC LIMIT 100`, args),
    db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE p.status='approved')::int AS approved,
      count(*) FILTER (WHERE p.status='declined')::int AS declined, count(*) FILTER (WHERE p.status='refunded')::int AS refunded,
      coalesce(sum(p.amount) FILTER (WHERE p.status='approved'),0)::text AS volume
      FROM payments p WHERE ${scope}`, args),
    db.query(`SELECT to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,
      coalesce(sum(p.amount) FILTER (WHERE p.status='approved'),0)::text AS volume
      FROM payments p WHERE ${scope} AND p.created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '6 days'
      GROUP BY 1 ORDER BY 1`, args),
    actor.role === 'customer' ? db.query("SELECT id,display_name FROM users WHERE role='merchant' ORDER BY display_name") : null
  ]);
  return reply({ actor, payments: list.rows, stats: stats.rows[0], series: series.rows, merchants: merchants?.rows ?? [] });
}

async function pay(request: NextRequest, actor: Actor) {
  if (actor.role !== 'customer') throw new Failure(403, 'Only customers can create payments');
  const input = parse(await body(request), paymentSchema);
  const result = await transaction(client => idempotent(client, actor, 'payment', request.headers.get('idempotency-key'), input, async () => {
    await client.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE', [actor.id]);
    const merchant = await client.query("SELECT id FROM users WHERE id=$1 AND role='merchant'", [input.merchantId]);
    if (!merchant.rowCount) throw new Failure(404, 'Merchant not found');
    const { rows: [count] } = await client.query("SELECT count(*)::int AS value FROM payments WHERE customer_id=$1 AND created_at>=now()-interval '10 minutes'", [actor.id]);
    const { risk, reasons, status } = scoreRisk(input.amount, count.value);
    const { rows: [payment] } = await client.query(
      'INSERT INTO payments(customer_id,merchant_id,amount,reference,status,risk,reasons) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id,amount,currency,reference,status,risk,reasons,created_at',
      [actor.id, input.merchantId, input.amount, input.reference, status, risk, reasons]
    );
    return payment;
  }));
  return reply(result, result.replayed ? 200 : 201);
}

async function refund(request: NextRequest, actor: Actor, id: string) {
  if (actor.role === 'customer') throw new Failure(403, 'Only merchants and administrators can issue refunds');
  if (!uuid.safeParse(id).success) throw new Failure(404, 'Payment not found');
  const result = await transaction(client => idempotent(client, actor, 'refund', request.headers.get('idempotency-key'), { id }, async () => {
    const { rows: [payment] } = await client.query(
      'SELECT status FROM payments WHERE id=$1 AND ($2::boolean OR merchant_id=$3) FOR UPDATE',
      [id, actor.role === 'admin', actor.id]
    );
    if (!payment) throw new Failure(404, 'Payment not found');
    if (payment.status !== 'approved') throw new Failure(409, 'Only approved payments can be refunded');
    await client.query("UPDATE payments SET status='refunded' WHERE id=$1", [id]);
    await client.query('INSERT INTO refunds(payment_id,actor_id) VALUES ($1,$2)', [id, actor.id]);
    return { id, status: 'refunded' };
  }));
  return reply(result, result.replayed ? 200 : 201);
}

async function webhook(request: NextRequest) {
  const secret = process.env.WEBHOOK_SECRET ?? '';
  if (secret.length < 32) throw new Failure(503, 'Webhook receiver unavailable');
  const timestamp = request.headers.get('x-payshield-timestamp') ?? '';
  const signature = request.headers.get('x-payshield-signature') ?? '';
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 || !/^[a-f0-9]{64}$/.test(signature))
    throw new Failure(401, 'Invalid webhook signature or timestamp');
  const raw = await body(request);
  const expected = createHmac('sha256', secret).update(timestamp + '.').update(raw).digest('hex');
  if (!equal(expected, signature)) throw new Failure(401, 'Invalid webhook signature or timestamp');
  const event = parse(raw, webhookSchema);
  const result = await db.query(
    'INSERT INTO webhook_receipts(id,payment_id) SELECT $1,id FROM payments WHERE id=$2 ON CONFLICT DO NOTHING RETURNING id',
    [event.id, event.paymentId]
  );
  if (!result.rowCount) throw new Failure(409, 'Webhook already received or payment unavailable');
  return reply({ received: true }, 201);
}

async function handle(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const route = path.join('/');
  try {
    if (request.method === 'GET' && route === 'health') {
      await db.query('SELECT 1');
      if (!await rateLimit('health', 120, 60)) return reply({ error: 'Too many health requests' }, 429);
      return reply({ status: 'ok' });
    }
    if (request.method === 'POST' && route === 'webhooks/provider') return await webhook(request);
    if (request.method === 'POST' && request.headers.get('origin') !== process.env.APP_ORIGIN)
      throw new Failure(403, 'Invalid request origin');
    if (request.method === 'POST' && route === 'auth/login') return await signIn(request);
    if (request.method === 'GET' && route === 'preview' && process.env.DEMO_PREVIEW === 'true') return reply(syntheticOverview());
    const actor = await actorFor(request);
    if (request.method === 'GET' && route === 'overview') return await overview(actor);
    if (request.method === 'POST' && route === 'auth/logout') {
      await db.query('DELETE FROM sessions WHERE token_hash=$1', [hash(request.cookies.get(cookieName)!.value)]);
      const response = reply({ signedOut: true });
      response.cookies.set(cookieName, '', { ...cookieOptions, maxAge: 0 });
      return response;
    }
    if (request.method === 'POST' && route === 'payments') return await pay(request, actor);
    if (request.method === 'POST' && path.length === 3 && path[0] === 'payments' && path[2] === 'refund')
      return await refund(request, actor, path[1]);
    throw new Failure(404, 'Endpoint not found');
  } catch (error) {
    if (error instanceof Failure) return reply({ error: error.message }, error.status);
    console.error('API failure', route, error instanceof Error ? error.name : 'unknown');
    return reply({ error: 'Service temporarily unavailable' }, 503);
  }
}

export { handle as GET, handle as POST };

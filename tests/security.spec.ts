import { createHmac, randomUUID } from 'node:crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { fixtureStore, login, origin } from './fixtures';
import { totp } from '../lib/crypto.mjs';

test('session requires MFA, rejects reused factors and revokes on logout', async ({ request, playwright }) => {
  const fixtures = fixtureStore();
  try {
    const account = await fixtures.account('customer');
    expect((await request.get('/api/overview')).status()).toBe(401);
    const valid = totp(account.secret);
    const step = Math.floor(Date.now() / 30000);
    const nearby = [-2, -1, 0, 1, 2].map(offset => totp(account.secret, step + offset));
    const wrong = ['000000', '111111', '222222', '333333', '444444', '555555'].find(code => !nearby.includes(code));
    expect((await login(request, account, wrong)).status()).toBe(401);
    const accepted = await login(request, account, valid);
    expect(accepted.status()).toBe(200);
    expect(accepted.headers()['set-cookie']).toMatch(/HttpOnly.*SameSite=strict/i);
    const other = await playwright.request.newContext({ baseURL: origin });
    try { expect((await login(other, account, valid)).status()).toBe(401); } finally { await other.dispose(); }
    expect((await request.post('/api/auth/logout', { headers: { origin: 'https://elsewhere.invalid' } })).status()).toBe(403);
    const cookie = accepted.headers()['set-cookie'].split(';')[0];
    expect((await request.post('/api/auth/logout', { headers: { origin } })).status()).toBe(200);
    expect((await request.get('/api/overview', { headers: { cookie } })).status()).toBe(401);
  } finally { await fixtures.dispose(); }
});

test('customer ownership, merchant scope and administrator permissions', async ({ playwright }) => {
  const fixtures = fixtureStore();
  const clients: APIRequestContext[] = [];
  try {
    for (const role of ['customer', 'customer', 'merchant', 'merchant', 'admin'] as const) {
      const account = await fixtures.account(role);
      const client = await playwright.request.newContext({ baseURL: origin });
      clients.push(client);
      expect((await login(client, account)).status()).toBe(200);
    }
    const [customer, second, merchant, other, admin] = clients;
    const merchantId = (await (await merchant.get('/api/overview')).json()).actor.id;
    const create = (client: APIRequestContext) => client.post('/api/payments', {
      headers: { origin, 'Idempotency-Key': randomUUID() }, data: { merchantId, amount: 2500, reference: 'Scope check' }
    });
    expect((await create(merchant)).status()).toBe(403);
    expect((await create(admin)).status()).toBe(403);
    const created = await create(customer);
    expect(created.status()).toBe(201);
    const { data: { id } } = await created.json();
    for (const [client, visible] of [[customer, true], [second, false], [merchant, true], [other, false], [admin, true]] as const) {
      const result = await (await client.get('/api/overview')).json();
      expect(result.payments.some((payment: { id: string }) => payment.id === id)).toBe(visible);
      expect(result.actor).not.toHaveProperty('mfa_secret');
    }
    const refund = (client: APIRequestContext, key = randomUUID()) => client.post('/api/payments/' + id + '/refund', { headers: { origin, 'Idempotency-Key': key } });
    expect((await refund(customer)).status()).toBe(403);
    expect((await refund(other)).status()).toBe(404);
    const key = randomUUID();
    expect((await refund(admin, key)).status()).toBe(201);
    expect((await refund(admin, key)).status()).toBe(200);
    expect((await refund(merchant)).status()).toBe(409);
  } finally {
    await Promise.all(clients.map(client => client.dispose()));
    await fixtures.dispose();
  }
});

test('payment retries, validation, fraud scoring and concurrent refunds', async ({ request, playwright }) => {
  const fixtures = fixtureStore();
  const merchantRequest = await playwright.request.newContext({ baseURL: origin });
  try {
    const customer = await fixtures.account('customer');
    const merchant = await fixtures.account('merchant');
    expect((await login(request, customer)).status()).toBe(200);
    expect((await login(merchantRequest, merchant)).status()).toBe(200);
    const input = { merchantId: merchant.id, amount: 1250, reference: 'Concurrency check' };
    const key = randomUUID();
    const create = (data: unknown, idempotency: string = key) => request.post('/api/payments', { headers: { origin, 'Idempotency-Key': idempotency }, data: data as object });
    expect((await create({ ...input, amount: -1 })).status()).toBe(400);
    expect((await create({ ...input, status: 'approved' })).status()).toBe(400);
    expect((await create(input, 'invalid')).status()).toBe(400);
    const results = await Promise.all(Array.from({ length: 4 }, () => create(input)));
    expect(results.map(response => response.status()).sort()).toEqual([200, 200, 200, 201]);
    const ids = new Set(await Promise.all(results.map(async response => (await response.json()).data.id)));
    expect(ids.size).toBe(1);
    expect((await create({ ...input, amount: 2500 })).status()).toBe(409);
    const declined = await create({ ...input, amount: 200000 }, randomUUID());
    expect(declined.status()).toBe(201);
    const declinedData = (await declined.json()).data;
    expect(declinedData).toMatchObject({ status: 'declined', risk: 60, reasons: ['High amount'] });
    expect((await create(input, randomUUID())).status()).toBe(201);
    const velocity = await create({ ...input, amount: 50000 }, randomUUID());
    expect((await velocity.json()).data).toMatchObject({ status: 'declined', risk: 70, reasons: ['Elevated amount', 'Elevated account velocity'] });
    const refund = (id: string) => merchantRequest.post('/api/payments/' + id + '/refund', { headers: { origin, 'Idempotency-Key': randomUUID() } });
    const refunds = await Promise.all([refund([...ids][0]), refund([...ids][0])]);
    expect(refunds.map(response => response.status()).sort()).toEqual([201, 409]);
    expect((await refund(declinedData.id)).status()).toBe(409);
  } finally {
    await merchantRequest.dispose();
    await fixtures.dispose();
  }
});

test('webhook verifies the raw body and timestamp and records a signed event once', async ({ request }) => {
  const fixtures = fixtureStore();
  try {
    const customer = await fixtures.account('customer');
    const merchant = await fixtures.account('merchant');
    expect((await login(request, customer)).status()).toBe(200);
    const created = await request.post('/api/payments', {
      headers: { origin, 'Idempotency-Key': randomUUID() },
      data: { merchantId: merchant.id, amount: 2000, reference: 'Webhook check' }
    });
    expect(created.status()).toBe(201);
    const raw = JSON.stringify({ id: randomUUID(), paymentId: (await created.json()).data.id, type: 'payment.observed' });
    const now = Math.floor(Date.now() / 1000);
    const sign = (time: number) => createHmac('sha256', process.env.WEBHOOK_SECRET!).update(time + '.' + raw).digest('hex');
    const send = (time: number, data = raw) => request.post('/api/webhooks/provider', {
      data, headers: { 'Content-Type': 'application/json', 'X-PayShield-Timestamp': String(time), 'X-PayShield-Signature': sign(time) }
    });
    expect((await send(now, raw + ' ')).status()).toBe(401);
    expect((await send(now - 301)).status()).toBe(401);
    expect((await send(now + 301)).status()).toBe(401);
    const deliveries = await Promise.all([send(now), send(now)]);
    expect(deliveries.map(response => response.status()).sort()).toEqual([201, 409]);
  } finally { await fixtures.dispose(); }
});

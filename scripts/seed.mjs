import pg from 'pg';
import { syntheticPayments } from '../lib/synthetic.mjs';
import { encryptSecret, passwordHash } from '../lib/crypto.mjs';

if (process.env.DEMO_SEED !== 'true') throw new Error('Set DEMO_SEED=true for an isolated sandbox');
const accounts = [
  ['customer', 'Maya Chen', '3132333435363738393031323334353637383930'],
  ['second', 'Theo Ellis', '3232333435363738393031323334353637383930'],
  ['merchant', 'Northstar Studio', '3332333435363738393031323334353637383930'],
  ['other', 'Juniper Market', '3432333435363738393031323334353637383930'],
  ['admin', 'Alex Morgan', '3532333435363738393031323334353637383930']
];
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query('BEGIN');
  const ids = {};
  for (const [name, displayName, secret] of accounts) {
    const email = name + '@payshield.test';
    const role = name === 'second' ? 'customer' : name === 'other' ? 'merchant' : name;
    const result = await db.query(
      'INSERT INTO users(email,display_name,role,password_hash,mfa_secret) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(email) DO UPDATE SET email=EXCLUDED.email RETURNING id',
      [email, displayName, role, await passwordHash('Sandbox-PayShield-24!'), encryptSecret(Buffer.from(secret, 'hex'), email)]
    );
    ids[name] = result.rows[0].id;
  }
  for (const payment of syntheticPayments()) {
    const alternate = payment.merchant === 'Juniper Market';
    const merchant = alternate ? ids.other : ids.merchant;
    await db.query(
      'INSERT INTO payments(id,customer_id,merchant_id,amount,reference,status,risk,reasons,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
      [payment.id, alternate ? ids.second : ids.customer, merchant, payment.amount, payment.reference, payment.status, payment.risk, payment.reasons, payment.created_at]
    );
    if (payment.status === 'refunded') await db.query('INSERT INTO refunds(payment_id,actor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [payment.id, merchant]);
  }
  await db.query('COMMIT');
  console.log('Synthetic accounts and 70 transaction fixtures are available.');
} finally {
  await db.end();
}

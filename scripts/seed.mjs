import pg from 'pg';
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
  const references = ['Studio subscription','Design services','March invoice','Workshop access','Digital storefront','Brand consultancy','Annual membership','Creative assets'];
  for (let index = 0; index < 70; index++) {
    const id = 'e0000000-0000-4000-8000-' + String(index).padStart(12, '0');
    const risk = index % 9 === 0 ? 80 : index % 5 === 0 ? 35 : 5;
    const status = risk > 60 ? 'declined' : index % 11 === 0 ? 'refunded' : 'approved';
    const amount = risk === 80 ? 250000 + index * 1100 : 2400 + (index * 7193) % 91000;
    const date = new Date(Date.now() - index * 9800000);
    const merchant = index % 4 === 0 ? ids.other : ids.merchant;
    await db.query(
      'INSERT INTO payments(id,customer_id,merchant_id,amount,reference,status,risk,reasons,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
      [id, index % 4 === 0 ? ids.second : ids.customer, merchant, amount, references[index % references.length], status, risk, risk === 80 ? ['High amount', 'Elevated account velocity'] : risk === 35 ? ['Elevated amount'] : [], date]
    );
    if (status === 'refunded') await db.query('INSERT INTO refunds(payment_id,actor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, merchant]);
  }
  await db.query('COMMIT');
  console.log('Synthetic accounts and 70 transaction fixtures are available.');
} finally {
  await db.end();
}

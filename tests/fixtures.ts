import { randomBytes, randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import pg from 'pg';
import { encryptSecret, passwordHash, totp } from '../lib/crypto.mjs';
import type { Role } from '../lib/payments';

export const origin = 'http://localhost:3100';
export const password = 'Fixture-' + randomUUID();
export function fixtureStore() {
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const ids: string[] = [];
  return {
    async account(role: Role) {
      const id = randomUUID();
      const email = id + '@fixture.payshield.test';
      const secret = randomBytes(20);
      await db.query('INSERT INTO users(id,email,display_name,role,password_hash,mfa_secret) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, email, 'Test ' + role, role, await passwordHash(password), encryptSecret(secret, email)]);
      ids.push(id);
      return { id, email, secret };
    },
    async dispose() {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const scoped = 'SELECT id FROM payments WHERE customer_id=ANY($1::uuid[]) OR merchant_id=ANY($1::uuid[])';
        await client.query('DELETE FROM webhook_receipts WHERE payment_id IN (' + scoped + ')', [ids]);
        await client.query('DELETE FROM refunds WHERE payment_id IN (' + scoped + ') OR actor_id=ANY($1::uuid[])', [ids]);
        await client.query('DELETE FROM payments WHERE id IN (' + scoped + ')', [ids]);
        await client.query('DELETE FROM idempotency WHERE actor_id=ANY($1::uuid[])', [ids]);
        await client.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [ids]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
        await db.end();
      }
    }
  };
}

export type Account = Awaited<ReturnType<ReturnType<typeof fixtureStore>['account']>>;
export function login(request: APIRequestContext, account: Account, code = totp(account.secret)) {
  return request.post('/api/auth/login', { headers: { origin }, data: { email: account.email, password, code } });
}

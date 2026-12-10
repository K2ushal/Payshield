import type { PoolClient } from 'pg';
import { hash } from './crypto.mjs';

export type Role = 'customer' | 'merchant' | 'admin';
export type Actor = { id: string; role: Role; display_name: string; email: string };
export class Failure extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function idempotent<T>(
  client: PoolClient, actor: Actor, operation: string, key: string | null, input: unknown, work: () => Promise<T>
): Promise<{ data: T; replayed: boolean }> {
  if (!key || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new Failure(400, 'A valid Idempotency-Key is required');
  const identity = [actor.id, operation, key];
  const fingerprint = hash(JSON.stringify(input));
  const inserted = await client.query(
    'INSERT INTO idempotency(actor_id,operation,key,fingerprint) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
    [...identity, fingerprint]
  );
  if (!inserted.rowCount) {
    const { rows: [prior] } = await client.query(
      'SELECT fingerprint,response FROM idempotency WHERE actor_id=$1 AND operation=$2 AND key=$3', identity
    );
    if (prior.fingerprint !== fingerprint) throw new Failure(409, 'Idempotency key already used with different input');
    return { data: prior.response as T, replayed: true };
  }
  const data = await work();
  await client.query('UPDATE idempotency SET response=$4 WHERE actor_id=$1 AND operation=$2 AND key=$3', [...identity, JSON.stringify(data)]);
  return { data, replayed: false };
}

export function scoreRisk(amount: number, previousAttempts: number) {
  let risk = 5;
  const reasons: string[] = [];
  if (amount >= 200000) {
    risk += 55;
    reasons.push('High amount');
  } else if (amount >= 50000) {
    risk += 30;
    reasons.push('Elevated amount');
  }
  if (previousAttempts >= 3) {
    risk += 35;
    reasons.push('Elevated account velocity');
  }
  return { risk, reasons, status: risk >= 60 ? 'declined' : 'approved' };
}

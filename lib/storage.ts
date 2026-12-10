import pg, { type PoolClient } from 'pg';
import { createClient } from 'redis';

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const redis = createClient({ url: process.env.REDIS_URL, socket: { connectTimeout: 2000, reconnectStrategy: false } });
redis.on('error', () => console.error('Redis connection error'));
let connection: Promise<unknown> | undefined;

async function readyRedis() {
  if (!redis.isReady) {
    connection ??= redis.connect().finally(() => { connection = undefined; });
    await connection;
  }
  return redis;
}

export async function checkRedis() {
  await (await readyRedis()).ping();
}

export async function rateLimit(key: string, max: number, seconds: number) {
  const count = await (await readyRedis()).eval(
    "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
    { keys: ['payshield:' + key], arguments: [String(seconds)] }
  );
  return Number(count) <= max;
}

export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

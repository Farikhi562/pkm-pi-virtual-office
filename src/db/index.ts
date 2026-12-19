import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

type DB = NodePgDatabase<typeof schema>;
const g = globalThis as unknown as { __pkmPool?: Pool; __pkmDb?: DB };

export function getPool(): Pool {
  if (!g.__pkmPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
    g.__pkmPool = new Pool({ connectionString: url, max: process.env.VERCEL ? 3 : 10, idleTimeoutMillis: process.env.VERCEL ? 5000 : 30000, connectionTimeoutMillis: 10000 });
  }
  return g.__pkmPool;
}

export const db: DB = new Proxy({} as DB, {
  get(_t, prop) {
    if (!g.__pkmDb) g.__pkmDb = drizzle(getPool(), { schema });
    return (g.__pkmDb as any)[prop];
  },
});

export async function closeDb() {
  if (g.__pkmPool) { await g.__pkmPool.end(); g.__pkmPool = undefined; g.__pkmDb = undefined; }
}
export { schema };

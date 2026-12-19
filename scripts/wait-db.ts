import 'dotenv/config';
import { Pool } from 'pg';

/** Waits up to 60 s for PostgreSQL to accept connections. Used by the Windows scripts. */
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL is missing in .env'); process.exit(1); }
  for (let i = 0; i < 30; i++) {
    const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
    try { await pool.query('select 1'); await pool.end(); console.log('Database is ready.'); return; }
    catch (e: any) { await pool.end().catch(() => {}); if (i === 29) { console.error('Database not reachable: ' + e.message); process.exit(1); } }
    await new Promise((r) => setTimeout(r, 2000));
  }
}
main();

// Creates .env from .env.example with random secrets (used by setup-windows.bat). Never overwrites an existing .env.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
if (existsSync('.env')) { console.log('.env already exists — keeping it.'); process.exit(0); }
const dbPass = randomBytes(18).toString('base64url');
const secret = randomBytes(36).toString('base64url');
const external = process.argv[2]; // optional DATABASE_URL for an existing PostgreSQL install
let env = readFileSync('.env.example', 'utf8')
  .replace(/^APP_SECRET=.*$/m, `APP_SECRET=${secret}`)
  .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${dbPass}`)
  .replace(/^DATABASE_URL=.*$/m, external ? `DATABASE_URL=${external}` : `DATABASE_URL=postgresql://pkm:${dbPass}@localhost:5432/pkmpi`);
writeFileSync('.env', env);
console.log('.env created with a random database password and APP_SECRET.');

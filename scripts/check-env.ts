import 'dotenv/config';
import { freeOnlyPolicy } from '../src/lib/env';

const problems: string[] = [];
if (!process.env.DATABASE_URL) problems.push('DATABASE_URL is missing');
const s = process.env.APP_SECRET || process.env.AUTH_SECRET || '';
if (s.length < 32 || s.startsWith('replace_with')) problems.push('APP_SECRET (or AUTH_SECRET) must be a random string of at least 32 characters');
const pol = freeOnlyPolicy();
if (!pol.ok) problems.push(...pol.violations);
if (problems.length) { console.error('Configuration problems:\n - ' + problems.join('\n - ')); process.exit(1); }
console.log('Configuration OK (free-only mode enforced).');

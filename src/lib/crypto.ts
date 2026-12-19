import { appSecret } from './runtime';
import { createHash, randomBytes, createCipheriv, createDecipheriv, scryptSync } from 'node:crypto';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

function key() {
  const secret = appSecret();
  if (!secret || secret.length < 32 || secret.startsWith('replace_with')) {
    throw new Error('APP_SECRET (or AUTH_SECRET) must be set to a random value of at least 32 characters.');
  }
  return scryptSync(secret, 'pkm-pi-virtual-office', 32);
}

/** AES-256-GCM. Used for API keys stored in the database. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}
export function decryptSecret(blob: string): string {
  const [iv, tag, data] = blob.split('.');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
export function maskSecret(s: string | null | undefined) {
  if (!s) return null;
  return '•••• ' + (s.length > 8 ? s.slice(-4) : '');
}

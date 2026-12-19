import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { eq, and, gt } from 'drizzle-orm';
import { db, schema } from '@/db';
import { randomToken, sha256 } from './crypto';
import { appUrl } from './runtime';

export const SESSION_COOKIE = 'pkm_session';
const SESSION_DAYS = 14;

export type Member = typeof schema.members.$inferSelect;
export type SafeMember = Omit<Member, 'passwordHash' | 'inviteTokenHash'>;

export const hashPassword = (p: string) => bcrypt.hash(p, 12);
export const verifyPassword = (p: string, h: string) => bcrypt.compare(p, h);

export function validatePassword(p: string): string | null {
  if (p.length < 10) return 'Password must be at least 10 characters.';
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'Password must contain letters and numbers.';
  return null;
}

export async function createSession(memberId: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db.insert(schema.sessions).values({ id: sha256(token), memberId, expiresAt });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', path: '/', expires: expiresAt,
    secure: appUrl().startsWith('https://'),
  });
}

export async function memberFromToken(token: string | undefined | null): Promise<SafeMember | null> {
  if (!token) return null;
  const rows = await db.select({ m: schema.members }).from(schema.sessions)
    .innerJoin(schema.members, eq(schema.sessions.memberId, schema.members.id))
    .where(and(eq(schema.sessions.id, sha256(token)), gt(schema.sessions.expiresAt, new Date())));
  const m = rows[0]?.m;
  if (!m || !m.active) return null;
  const safe: any = { ...m };
  delete safe.passwordHash; delete safe.inviteTokenHash;
  return safe as SafeMember;
}

export async function currentMember(): Promise<SafeMember | null> {
  const jar = await cookies();
  return memberFromToken(jar.get(SESSION_COOKIE)?.value);
}

export async function requireMember(): Promise<SafeMember> {
  const m = await currentMember();
  if (!m) redirect('/login');
  return m;
}

export async function destroySession() {
  const jar = await cookies();
  const t = jar.get(SESSION_COOKIE)?.value;
  if (t) await db.delete(schema.sessions).where(eq(schema.sessions.id, sha256(t)));
  jar.delete(SESSION_COOKIE);
}

export async function isSetupComplete() {
  const rows = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, 'setupComplete'));
  return rows[0]?.value === true;
}

'use server';
import { redirect } from 'next/navigation';
import { eq, and, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { createSession, destroySession, hashPassword, isSetupComplete, validatePassword, verifyPassword } from '@/lib/auth';
import { sha256 } from '@/lib/crypto';
import { logActivity } from '@/lib/audit';
import type { ActionState } from '@/lib/actionResult';

const attempts = new Map<string, { n: number; until: number }>();

export async function setupAdmin(_: ActionState, fd: FormData): Promise<ActionState> {
  if (await isSetupComplete()) return { ok: false, message: 'Setup is already complete. Sign in instead.' };
  const email = String(fd.get('email') ?? '').trim().toLowerCase();
  const password = String(fd.get('password') ?? '');
  if (!z.string().email().safeParse(email).success) return { ok: false, message: 'Enter a valid email.' };
  const pv = validatePassword(password); if (pv) return { ok: false, message: pv };
  if (password !== String(fd.get('password2') ?? '')) return { ok: false, message: 'Passwords do not match.' };
  // The team leader (division LEAD, role ADMIN) becomes the first administrator.
  const [admin] = await db.select().from(schema.members).where(eq(schema.members.role, 'ADMIN'));
  if (!admin) return { ok: false, message: 'Database is not seeded. Run setup-windows.bat (or npm run db:seed).' };
  await db.update(schema.members).set({ email, passwordHash: await hashPassword(password), active: true }).where(eq(schema.members.id, admin.id));
  await db.execute(sql`insert into app_settings(key, value) values ('setupComplete', 'true'::jsonb) on conflict (key) do update set value = 'true'::jsonb`);
  await logActivity('system', admin.id, 'setup.complete', `Administrator account created for ${admin.fullName}`);
  await createSession(admin.id);
  redirect('/settings/providers?welcome=1');
}

export async function login(_: ActionState, fd: FormData): Promise<ActionState> {
  const email = String(fd.get('email') ?? '').trim().toLowerCase();
  const password = String(fd.get('password') ?? '');
  const a = attempts.get(email);
  if (a && a.until > Date.now()) return { ok: false, message: 'Too many attempts. Wait a few minutes.' };
  const [m] = await db.select().from(schema.members).where(eq(schema.members.email, email));
  if (!m || !m.passwordHash || !m.active || !(await verifyPassword(password, m.passwordHash))) {
    const n = (a?.n ?? 0) + 1;
    attempts.set(email, { n, until: n >= 5 ? Date.now() + 5 * 60_000 : 0 });
    return { ok: false, message: 'Email or password is incorrect.' };
  }
  attempts.delete(email);
  await createSession(m.id);
  await logActivity('member', m.id, 'auth.login', '');
  redirect('/dashboard');
}

export async function logout() {
  await destroySession();
  redirect('/login');
}

export async function activate(_: ActionState, fd: FormData): Promise<ActionState> {
  const token = String(fd.get('token') ?? '');
  const email = String(fd.get('email') ?? '').trim().toLowerCase();
  const password = String(fd.get('password') ?? '');
  if (!z.string().email().safeParse(email).success) return { ok: false, message: 'Enter a valid email.' };
  const pv = validatePassword(password); if (pv) return { ok: false, message: pv };
  if (password !== String(fd.get('password2') ?? '')) return { ok: false, message: 'Passwords do not match.' };
  const [m] = await db.select().from(schema.members).where(and(eq(schema.members.inviteTokenHash, sha256(token)), gt(schema.members.inviteExpiresAt, new Date())));
  if (!m) return { ok: false, message: 'This invitation link is invalid or has expired. Ask the team leader for a new one.' };
  const [taken] = await db.select().from(schema.members).where(eq(schema.members.email, email));
  if (taken && taken.id !== m.id) return { ok: false, message: 'That email is already used by another member.' };
  await db.update(schema.members).set({ email, passwordHash: await hashPassword(password), active: true, inviteTokenHash: null, inviteExpiresAt: null }).where(eq(schema.members.id, m.id));
  await logActivity('member', m.id, 'auth.activate', `${m.fullName} activated their account`);
  await createSession(m.id);
  redirect('/dashboard');
}

import { db, schema } from '@/db';
import { sql } from 'drizzle-orm';
import { AGENTS, MEMBERS, PROJECT, PROPOSAL_SECTIONS, PROVIDER_DEFAULTS, PROVIDER_DEFAULTS_CLOUD } from './seedData';
import { DEFAULT_BUDGET_CONFIG } from './finance/calc';
import { DEFAULT_ALLOWLIST } from './llm/freeOnly';

/** Idempotent: safe to run many times. Never overwrites data the team has edited. */
export async function seedDatabase() {
  const existing = await db.select().from(schema.project).limit(1);
  if (!existing.length) await db.insert(schema.project).values(PROJECT);

  for (const m of MEMBERS) {
    await db.insert(schema.members).values({ ...m, responsibilities: [...m.responsibilities] }).onConflictDoNothing();
  }
  for (const a of AGENTS) {
    await db.insert(schema.agents).values({
      id: a.id, name: a.name, role: a.role, supportsMemberId: a.supportsMemberId, instructions: a.instructions,
      capabilities: [...a.capabilities], permissions: [...a.permissions], appearance: { ...a.appearance },
    }).onConflictDoUpdate({
      target: schema.agents.id,
      set: { role: a.role, instructions: a.instructions, capabilities: [...a.capabilities], permissions: [...a.permissions] },
    });
  }
  let order = 0;
  for (const s of PROPOSAL_SECTIONS) {
    await db.insert(schema.proposalSections).values({
      chapter: s.chapter, chapterTitle: s.chapterTitle, code: s.code, title: s.title, order: order++, ownerMemberId: s.owner,
    }).onConflictDoNothing();
  }
  for (const c of DEFAULT_BUDGET_CONFIG) {
    await db.insert(schema.budgetConfig).values({ ...c, note: 'Seeded from the PKM 2026 guide. Verify for your program year.' }).onConflictDoNothing();
  }
  const cloud = process.env.SEED_PROFILE === 'cloud' || !!process.env.VERCEL;
  for (const p of cloud ? PROVIDER_DEFAULTS_CLOUD : PROVIDER_DEFAULTS) {
    await db.insert(schema.providerConfigs).values({ ...p, allowlist: DEFAULT_ALLOWLIST[p.id] ?? [] }).onConflictDoNothing();
  }
  await db.execute(sql`insert into app_settings(key, value) values ('seededAt', ${JSON.stringify(new Date().toISOString())}::jsonb) on conflict do nothing`);
}

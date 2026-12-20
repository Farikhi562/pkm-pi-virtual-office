/**
 * Integration tests for automatic Telegram project-update capture on a real PostgreSQL test database.
 * Telegram HTTP is intercepted in-process (no real bot/account is contacted). Every test goes through the
 * real webhook handler → capture service → database → team.notes / project.report read paths.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';

const TEST_URL = process.env.TEST_DATABASE_URL as string;
if (!TEST_URL) throw new Error('Set TEST_DATABASE_URL');
process.env.DATABASE_URL = TEST_URL;
process.env.APP_SECRET = process.env.APP_SECRET ?? 'test_secret_test_secret_test_secret_123';
process.env.UPLOAD_DIR = mkdtempSync(path.join(tmpdir(), 'pkm-capture-'));
process.env.LLM_TIMEOUT_MS = '5000';
delete process.env.VERCEL;

const realFetch = globalThis.fetch;
const sent: { method: string; body: any }[] = [];
let M: any;

beforeAll(async () => {
  const pool = new Pool({ connectionString: TEST_URL });
  await pool.query('drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;');
  await pool.end();
  const { drizzle } = await import('drizzle-orm/node-postgres');
  const { migrate } = await import('drizzle-orm/node-postgres/migrator');
  const p2 = new Pool({ connectionString: TEST_URL });
  await migrate(drizzle(p2), { migrationsFolder: 'drizzle' });
  await p2.end();

  globalThis.fetch = (async (url: any, init?: any) => {
    const u = String(url);
    if (u.startsWith('https://api.telegram.org/')) {
      const method = u.split('/').pop()!;
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      sent.push({ method, body });
      return new Response(JSON.stringify({ ok: true, result: method === 'sendMessage' ? { message_id: 1000 + sent.length } : true }), { headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, init);
  }) as any;

  M = {
    db: await import('@/db'),
    seed: await import('@/lib/seed'),
    drz: await import('drizzle-orm'),
    integ: await import('@/lib/channels/integrations'),
    hub: await import('@/lib/channels/hub'),
    tg: await import('@/lib/channels/telegram'),
    cap: await import('@/lib/capture/service'),
    tools: await import('@/lib/exec/tools'),
  };
  await M.seed.seedDatabase();
  await M.db.db.update(M.db.schema.members).set({ active: true });
  await M.integ.configureIntegration({ id: 'fauzan', role: 'ADMIN', division: 'LEAD' }, 'telegram', { botToken: '123:TEST', webhookSecret: 'sekret' });

  const code = await M.hub.createLinkCode('chantika', 'telegram');
  await M.tg.handleTelegramUpdate({ update_id: 10, message: { message_id: 10, chat: { id: 5551, type: 'private' }, from: { id: 5551, first_name: 'Chantika' }, text: `/link ${code}` } });
  sent.length = 0;
}, 60000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  await M?.db?.closeDb();
});

const S = () => M.db.schema;
let nextId = 100;
async function telegram(text: string, opts: { messageId?: number; updateId?: number } = {}) {
  const id = opts.messageId ?? ++nextId;
  const updateId = opts.updateId ?? id;
  const before = sent.length;
  await M.tg.handleTelegramUpdate({
    update_id: updateId,
    message: { message_id: id, chat: { id: 5551, type: 'private' }, from: { id: 5551, first_name: 'Chantika' }, text },
  });
  return { messageId: id, updateId, replies: sent.slice(before).filter((x) => x.method === 'sendMessage').map((x) => String(x.body.text ?? '')) };
}
async function captureByText(text: string) {
  const rows = await M.db.db.select().from(S().captures).where(M.drz.eq(S().captures.text, text)).orderBy(M.drz.desc(S().captures.id));
  return rows[0];
}

describe('Telegram automatic project-update capture (real DB)', () => {
  it('1. stores an informal partner update with traceable source and no invented facts', async () => {
    const text = 'Mitraku udh ketemu warung cirebonan.';
    const r = await telegram(text);
    expect(r.replies.length).toBe(1);
    expect(r.replies[0]).toMatch(/Siap, informasi perkembangan mitra sudah tercatat di database proyek/);
    expect(r.replies[0]).toMatch(/Mitra telah menemukan Warung Cirebonan/);
    expect(r.replies[0]).toMatch(/Nama resmi mitra: belum diketahui/);
    expect(r.replies[0]).toMatch(/Lokasi: belum diketahui/);
    const c = await captureByText(text);
    expect(c.status).toBe('applied');
    expect(c.memberId).toBe('chantika');
    expect(c.source).toBe('telegram');
    expect(c.sourceRef).toBe(`telegram:5551:${r.messageId}`);
    expect(c.idempotencyKey).toBe(`tg:5551:${r.messageId}`);
    expect(c.createdAt).toBeInstanceOf(Date);
    expect(c.text).toBe(text);
    expect(c.extracted.projectUpdate.category).toBe('perkembangan_mitra');
    expect(c.extracted.projectUpdate.facts).toBe('Mitra telah menemukan Warung Cirebonan.');
    expect(c.extracted.projectUpdate.officialPartnerName).toBeNull();
    expect(c.extracted.projectUpdate.ownerName).toBeNull();
    expect(c.extracted.projectUpdate.location).toBeNull();
    expect(c.extracted.projectUpdate.cooperationStatus).toBeNull();
    expect(c.extracted.projectUpdate.dateText).toBeNull();
    expect(c.applied.some((a: any) => a.table === 'captures' && a.id === c.id)).toBe(true);
  });

  it('2-4. captures plans, proposals, partner agreement, decisions, new partner info and task updates', async () => {
    const texts = [
      'Besok kami mau wawancara mitra.',
      'Hari ini sudah survei lokasi.',
      'Mitra setuju bekerja sama.',
      'Kami sudah mendapatkan data observasi.',
      'Proposal bab 1 sudah selesai.',
      'Kemarin sudah rapat sama dosen.',
      'Kita jadi pakai panel akustik serabut kelapa.',
      'Tim sepakat pakai metode ini.',
      'Mitra memilih jadwal pertemuan hari Jumat.',
      'Ada calon mitra baru.',
      'Pemilik warung bersedia menjadi mitra.',
      'Fawwaz sudah menyelesaikan desain.',
      'Dokumen sudah dikirim.',
      'Wawancara masih menunggu konfirmasi.',
    ];
    for (const text of texts) {
      const r = await telegram(text);
      expect(r.replies[0], text).toMatch(/sudah tercatat di database proyek/);
      const c = await captureByText(text);
      expect(c, text).toBeTruthy();
      expect(c.status, text).toBe('applied');
      expect(c.sourceRef, text).toMatch(/^telegram:5551:\d+$/);
      expect(c.extracted.projectUpdate.facts, text).toBeTruthy();
    }
    expect((await captureByText('Besok kami mau wawancara mitra.')).extracted.projectUpdate.category).toBe('kegiatan_proyek');
    expect((await captureByText('Mitra setuju bekerja sama.')).extracted.projectUpdate.cooperationStatus).toBe('setuju bekerja sama');
    expect((await captureByText('Proposal bab 1 sudah selesai.')).extracted.projectUpdate.category).toBe('proposal');
    expect((await captureByText('Kita jadi pakai panel akustik serabut kelapa.')).extracted.projectUpdate.category).toBe('keputusan_proyek');
    expect((await captureByText('Fawwaz sudah menyelesaikan desain.')).extracted.projectUpdate.category).toBe('update_tugas');
    expect((await captureByText('Dokumen sudah dikirim.')).extracted.projectUpdate.status).toBe('terkirim');
    expect((await captureByText('Wawancara masih menunggu konfirmasi.')).extracted.projectUpdate.status).toBe('menunggu konfirmasi');
    expect((await captureByText('Pemilik warung bersedia menjadi mitra.')).extracted.projectUpdate.ownerName).toBeNull();
  });

  it('5. does not store greetings/small talk as project notes', async () => {
    const before = await M.db.db.select().from(S().captures);
    const r = await telegram('Halo, apa kabar?');
    expect(r.replies.length).toBe(1);
    expect(r.replies[0]).not.toMatch(/sudah tercatat di database proyek/);
    const after = await M.db.db.select().from(S().captures);
    expect(after.length).toBe(before.length);
    expect(await captureByText('Halo, apa kabar?')).toBeUndefined();
  });

  it('6. asks a short clarification for ambiguous project-related messages without recording a note', async () => {
    const text = 'aku ada info soal mitra nih';
    const r = await telegram(text);
    expect(r.replies.length).toBe(1);
    expect(r.replies[0]).toMatch(/Maksudnya perkembangan apa ya/i);
    expect(r.replies[0]).toMatch(/Belum ada yang aku catat/i);
    const c = await captureByText(text);
    expect(c.status).toBe('ignored');
    expect(c.extracted.projectUpdate).toBeNull();
    const notes = await M.tools.TOOLS['team.notes'].run({ days: 7 } as any, {} as any);
    expect(notes.output.notes.some((n: any) => n.ref === `CAP-${c.id}`)).toBe(false);
  });

  it('7. duplicate delivery of the same Telegram message is stored once and not acknowledged twice', async () => {
    const text = 'Mitra baru warung cirebonan setuju.';
    const first = await telegram(text, { messageId: 401, updateId: 501 });
    const second = await telegram(text, { messageId: 401, updateId: 501 });
    expect(first.replies.length).toBe(1);
    expect(second.replies.length).toBe(0);
    const caps = await M.db.db.select().from(S().captures).where(M.drz.eq(S().captures.idempotencyKey, 'tg:5551:401'));
    expect(caps.length).toBe(1);
    expect(caps[0].sourceRef).toBe('telegram:5551:401');
    const inMsgs = await M.db.db.select().from(S().messages).where(M.drz.eq(S().messages.idempotencyKey, 'tg:5551:401'));
    expect(inMsgs.length).toBe(1);
  });

  it('8. database write failure returns failure text and never a false confirmation', async () => {
    // Failure while creating the structured partner record (capture row was inserted first).
    try {
      await M.db.db.execute(M.drz.sql.raw(`CREATE OR REPLACE FUNCTION test_fail_partner_insert() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'simulated partner failure'; END; $$ LANGUAGE plpgsql;`));
      await M.db.db.execute(M.drz.sql.raw(`CREATE TRIGGER test_fail_partner BEFORE INSERT ON partners FOR EACH ROW EXECUTE FUNCTION test_fail_partner_insert();`));
      const text = 'Mitraku udh ketemu warung gagal.';
      const r = await telegram(text, { messageId: 801, updateId: 801 });
      expect(r.replies.length).toBe(1);
      expect(r.replies[0]).toContain('Informasinya belum berhasil dicatat. Silakan coba kembali.');
      expect(r.replies[0]).not.toMatch(/sudah tercatat di database proyek/);
      const c = await captureByText(text);
      expect(c.status).toBe('failed');
      expect(c.applied).toEqual([]);
      const notes = await M.tools.TOOLS['team.notes'].run({ days: 7 } as any, {} as any);
      expect(notes.output.notes.some((n: any) => n.ref === `CAP-${c.id}`)).toBe(false);
    } finally {
      await M.db.db.execute(M.drz.sql.raw(`DROP TRIGGER IF EXISTS test_fail_partner ON partners`)).catch(() => {});
      await M.db.db.execute(M.drz.sql.raw(`DROP FUNCTION IF EXISTS test_fail_partner_insert()`)).catch(() => {});
    }

    // Failure on the capture INSERT itself: Telegram must still receive failure text, not a claim or silence.
    try {
      await M.db.db.execute(M.drz.sql.raw(`CREATE OR REPLACE FUNCTION test_fail_capture_insert() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'simulated capture insert failure'; END; $$ LANGUAGE plpgsql;`));
      await M.db.db.execute(M.drz.sql.raw(`CREATE TRIGGER test_fail_capture BEFORE INSERT ON captures FOR EACH ROW EXECUTE FUNCTION test_fail_capture_insert();`));
      const text = 'Proposal bab 2 sudah selesai.';
      const r = await telegram(text, { messageId: 802, updateId: 802 });
      expect(r.replies.length).toBe(1);
      expect(r.replies[0]).toContain('Informasinya belum berhasil dicatat. Silakan coba kembali.');
      expect(r.replies[0]).not.toMatch(/sudah tercatat di database proyek/);
      expect(await captureByText(text)).toBeUndefined();
    } finally {
      await M.db.db.execute(M.drz.sql.raw(`DROP TRIGGER IF EXISTS test_fail_capture ON captures`)).catch(() => {});
      await M.db.db.execute(M.drz.sql.raw(`DROP FUNCTION IF EXISTS test_fail_capture_insert()`)).catch(() => {});
    }
  });

  it('9. team.notes reads the saved note with original text, extraction, source and time', async () => {
    const res = await M.tools.TOOLS['team.notes'].run({ days: 7 } as any, {} as any);
    const c = await captureByText('Mitraku udh ketemu warung cirebonan.');
    const note = res.output.notes.find((n: any) => n.ref === `CAP-${c.id}`);
    expect(note).toBeTruthy();
    expect(note.by).toBe('chantika');
    expect(note.source).toBe('telegram');
    expect(note.sourceRef).toMatch(/^telegram:5551:\d+$/);
    expect(note.text).toBe('Mitraku udh ketemu warung cirebonan.');
    expect(note.category).toBe('perkembangan_mitra');
    expect(note.facts).toBe('Mitra telah menemukan Warung Cirebonan.');
    expect(note.extracted.officialPartnerName).toBeNull();
    expect(note.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });

  it('10. project.report includes the recent team note and counts it', async () => {
    const res = await M.tools.TOOLS['project.report'].run({} as any, {} as any);
    const c = await captureByText('Mitraku udh ketemu warung cirebonan.');
    expect(res.output.recordedData.programActivityRecords.teamNotesLast30Days).toBeGreaterThanOrEqual(1);
    const note = res.output.recentTeamNotes.find((n: any) => n.ref === `CAP-${c.id}`);
    expect(note).toBeTruthy();
    expect(note.facts).toBe('Mitra telah menemukan Warung Cirebonan.');
    expect(JSON.stringify(res.output)).toContain('Warung Cirebonan');
  });
});

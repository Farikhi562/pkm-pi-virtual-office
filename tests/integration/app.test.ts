/**
 * Integration tests against a real PostgreSQL database (TEST_DATABASE_URL).
 * The LLM side uses a small local HTTP server that speaks the Ollama API. It is a TEST DOUBLE ONLY:
 * it lets us verify the full pipeline (queue → context → HTTP call → stored result → approvals)
 * without network access. It is never shipped or used by the application.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';

const TEST_URL = process.env.TEST_DATABASE_URL as string;
if (!TEST_URL) throw new Error('Set TEST_DATABASE_URL to an EMPTY test database (it is wiped), e.g. postgresql://pkm:PASS@localhost:5432/pkmpi_test');
process.env.DATABASE_URL = TEST_URL;
process.env.APP_SECRET = process.env.APP_SECRET ?? 'test_secret_test_secret_test_secret_123';
process.env.LLM_TIMEOUT_MS = '5000';

let mode: 'ok' | '429' = 'ok';
let lastBody: any = null;
const REPLY = 'Ringkasan: anggaran belum lengkap.\n\n```json\n{"actions":[{"type":"propose_expense","date":"2027-01-05","category":"materials","description":"Beli label kemasan","amount":150000,"source":"belmawa"},{"type":"create_issue","title":"not allowed for finance"}]}\n```';
const server = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'test-model:1b' }] }));
    if (req.url === '/api/chat') {
      lastBody = JSON.parse(body);
      const sys = lastBody.messages[0].content as string;
      if (sys.includes('extract facts from one evidence document')) {
        const label = /\[(EV-\d+ note ¶1)\]/.exec(lastBody.messages[1].content)?.[1];
        return res.end(JSON.stringify({ message: { content: '```json\n' + JSON.stringify({ summary: 'Pemilik mencatat penjualan manual.', facts: [{ type: 'problem', text: 'Pencatatan penjualan masih manual di buku', refs: [label] }, { type: 'quantity', text: 'Omzet 50 juta per bulan', refs: ['EV-999 p.1 ¶1'] }], missing: ['Data omzet bulanan'], suggestedSections: ['1.3', '9.9'] }) + '\n```' } }));
      }
      if (mode === '429') { res.statusCode = 429; res.setHeader('retry-after', '120'); return res.end(JSON.stringify({ error: 'too many requests' })); }
      return res.end(JSON.stringify({ message: { content: REPLY }, prompt_eval_count: 100, eval_count: 50 }));
    }
    res.statusCode = 404; res.end('{}');
  });
});

let M: any; // modules
let mockUrl = '';

beforeAll(async () => {
  const pool = new Pool({ connectionString: TEST_URL });
  await pool.query('drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;');
  await pool.end();
  const { drizzle } = await import('drizzle-orm/node-postgres');
  const { migrate } = await import('drizzle-orm/node-postgres/migrator');
  const p2 = new Pool({ connectionString: TEST_URL });
  await migrate(drizzle(p2), { migrationsFolder: 'drizzle' });
  await p2.end();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  mockUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  M = {
    db: await import('@/db'), seed: await import('@/lib/seed'), cmd: await import('@/lib/commands/registry'),
    orch: await import('@/lib/agents/orchestrator'), dom: await import('@/lib/services/domains'), drz: await import('drizzle-orm'),
  };
  await M.seed.seedDatabase();
  // activate the members so they can act
  await M.db.db.update(M.db.schema.members).set({ active: true });
});
afterAll(async () => { M?.orch.stopWorker(); server.close(); await M?.db.closeDb(); });

const member = async (id: string) => { const [m] = await M.db.db.select().from(M.db.schema.members).where(M.drz.eq(M.db.schema.members.id, id)); return m; };
const exec = async (id: string, input: string) => M.cmd.executeCommand(await member(id), input);
const job = async (id: number) => (await M.db.db.select().from(M.db.schema.agentJobs).where(M.drz.eq(M.db.schema.agentJobs.id, id)))[0];
const agent = async (id: string) => (await M.db.db.select().from(M.db.schema.agents).where(M.drz.eq(M.db.schema.agents.id, id)))[0];
const setOllama = (patch: any) => M.db.db.update(M.db.schema.providerConfigs).set(patch).where(M.drz.eq(M.db.schema.providerConfigs.id, 'ollama'));

describe('initialisation', () => {
  it('seeds 4 members, 5 agents, 22 proposal sections, 13 budget rules and 4 providers (idempotently)', async () => {
    await M.seed.seedDatabase();
    const { db, schema } = M.db;
    expect((await db.select().from(schema.members)).length).toBe(4);
    expect((await db.select().from(schema.agents)).map((a: any) => a.id).sort()).toEqual(['coordinator', 'finance', 'operations', 'product', 'technical']);
    expect((await db.select().from(schema.proposalSections)).length).toBe(22);
    expect((await db.select().from(schema.budgetConfig)).length).toBe(13);
    expect((await db.select().from(schema.providerConfigs)).length).toBe(4);
    expect((await db.select().from(schema.proposalSections)).every((s: any) => s.content === '')).toBe(true);
  });
});

describe('command center', () => {
  it('creates and persists a task with quoted arguments', async () => {
    const r = await exec('fauzan', '/task create --title "Prepare partner interview questions" --owner "Chantika Shinta Sonia" --priority high --due 2027-01-10');
    expect(r.ok).toBe(true); expect(r.text).toContain('TASK-001');
    const r2 = await exec('chantika', '/task mine');
    expect(r2.table.rows[0][1]).toBe('Prepare partner interview questions');
  });
  it('enforces permissions: a member cannot update someone else\'s task', async () => {
    const r = await exec('dian', '/task update TASK-001 --status done');
    expect(r.ok).toBe(false); expect(r.text).toMatch(/owner or the team leader/);
    const ok = await exec('chantika', '/task update TASK-001 --status in_progress');
    expect(ok.ok).toBe(true);
  });
  it('requires a blocker description when blocking and notifies the leader', async () => {
    expect((await exec('chantika', '/task update TASK-001 --status blocked')).ok).toBe(false);
    expect((await exec('chantika', '/task update TASK-001 --status blocked --blocker "Partner has not replied"')).ok).toBe(true);
    const n = await M.db.db.select().from(M.db.schema.notifications).where(M.drz.eq(M.db.schema.notifications.memberId, 'fauzan'));
    expect(n.some((x: any) => x.message.includes('blocked'))).toBe(true);
  });
  it('asks for confirmation on sensitive changes and enforces finance permissions', async () => {
    const c = '/finance expense add --amount 250000 --category transport --description "Ojek ke mitra" --date 2027-01-03';
    const first = await exec('dian', c);
    expect(first.needsConfirm).toBe(true);
    expect((await exec('fawwaz', c + ' --confirm')).ok).toBe(false);
    const ok = await exec('dian', c + ' --confirm');
    expect(ok.ok).toBe(true);
    const f = await M.dom.financeSnapshot();
    expect(f.ledger.expense).toBe(250000);
  });
  it('reports unknown and incomplete commands clearly', async () => {
    expect((await exec('fauzan', '/nonsense')).text).toMatch(/Unknown command/);
    expect((await exec('fauzan', '/task')).text).toMatch(/Did you mean/);
  });
});

describe('agents never fake work', () => {
  it('saves the request and does not start work when no free provider is reachable', async () => {
    await setOllama({ enabled: true, model: 'test-model:1b', baseUrl: 'http://127.0.0.1:9' });
    const r = await exec('dian', '/agent ask finance "Summarize expenditure and budget status."');
    expect(r.ok).toBe(true); expect(r.text).toMatch(/No free AI provider/);
    const [j] = await M.db.db.select().from(M.db.schema.agentJobs).orderBy(M.drz.desc(M.db.schema.agentJobs.id)).limit(1);
    await M.orch.runJob(j.id);
    const after = await job(j.id);
    expect(after.status).toBe('WAITING_PROVIDER');
    expect(after.result).toBeNull();
    expect((await agent('finance')).status).toBe('IDLE');
    const ev = await M.db.db.select().from(M.db.schema.agentEvents).where(M.drz.eq(M.db.schema.agentEvents.jobId, j.id));
    expect(ev.map((e: any) => e.type)).not.toContain('completed');
    expect(ev.map((e: any) => e.type)).not.toContain('started');
  });

  it('runs the real pipeline: context → LLM call → stored response → permitted actions → approval', async () => {
    await setOllama({ baseUrl: mockUrl, rateLimitedUntil: null });
    const [j] = await M.db.db.select().from(M.db.schema.agentJobs).orderBy(M.drz.desc(M.db.schema.agentJobs.id)).limit(1);
    await M.orch.retryJob(j.id);
    await M.orch.runJob(j.id);
    const done = await job(j.id);
    expect(done.status).toBe('WAITING_APPROVAL');
    expect(done.provider).toBe('ollama'); expect(done.model).toBe('test-model:1b');
    expect(done.result).toContain('Ringkasan: anggaran belum lengkap.');
    expect(done.result).toMatch(/Not permitted for this agent/);              // create_issue is not a finance permission
    // the LLM received real project data computed by the app
    expect(lastBody.messages[1].content).toContain('expenses Rp250.000');
    expect(lastBody.messages[0].content).toContain('Sena');
    expect((await agent('finance')).status).toBe('WAITING_APPROVAL');
    const [ap] = await M.db.db.select().from(M.db.schema.approvals).where(M.drz.eq(M.db.schema.approvals.status, 'pending'));
    expect(ap.domain).toBe('finance');
    // technical member cannot approve finance; finance member can
    await expect(M.dom.decideApproval(await member('fawwaz'), ap.id, true)).rejects.toThrow();
    const r = await M.dom.decideApproval(await member('dian'), ap.id, true);
    expect(r.status).toBe('approved');
    expect((await M.dom.financeSnapshot()).ledger.expense).toBe(400000);
    expect((await agent('finance')).status).toBe('IDLE');
    expect((await job(j.id)).status).toBe('COMPLETED');
  });

  it('detects quota errors (HTTP 429), marks the provider rate-limited, and keeps the job pending', async () => {
    mode = '429';
    const r = await exec('fauzan', '/agent ask coordinator "Prepare a unified report across all divisions."');
    expect(r.ok).toBe(true);
    const [j] = await M.db.db.select().from(M.db.schema.agentJobs).orderBy(M.drz.desc(M.db.schema.agentJobs.id)).limit(1);
    await M.orch.runJob(j.id);
    expect((await job(j.id)).status).toBe('WAITING_PROVIDER');
    const [p] = await M.db.db.select().from(M.db.schema.providerConfigs).where(M.drz.eq(M.db.schema.providerConfigs.id, 'ollama'));
    expect(p.rateLimitedUntil.getTime()).toBeGreaterThan(Date.now() + 100e3);
    const ev = await M.db.db.select().from(M.db.schema.providerEvents).where(M.drz.eq(M.db.schema.providerEvents.providerId, 'ollama'));
    expect(ev.map((e: any) => e.type)).toEqual(expect.arrayContaining(['rate_limit', 'fallback']));
    expect((await agent('coordinator')).status).toBe('IDLE');
    mode = 'ok';
  });

  it('rejects a paid/unknown model configuration even when enabled', async () => {
    await M.db.db.update(M.db.schema.providerConfigs).set({ enabled: true, model: 'gemini-2.5-pro', apiKeyEnc: null }).where(M.drz.eq(M.db.schema.providerConfigs.id, 'gemini'));
    process.env.GEMINI_API_KEY = 'dummy';
    await setOllama({ enabled: false });
    const { anyProviderReady } = await import('@/lib/llm/health');
    const r = await anyProviderReady();
    expect(r.ready).toBe(false); expect(r.reason).toMatch(/not on the verified free-model allowlist/);
    delete process.env.GEMINI_API_KEY;
    await setOllama({ enabled: true, rateLimitedUntil: null });
  });

  it('agents attend real scheduled meetings', async () => {
    await M.dom.addMeeting(await member('fauzan'), { title: 'Sync mitra', startAt: new Date(Date.now() - 60000), endAt: new Date(Date.now() + 600000), agentIds: ['product', 'technical'] });
    await M.orch.meetingTick();
    expect((await agent('product')).status).toBe('MEETING');
    expect((await agent('operations')).status).toBe('IDLE');
    await M.orch.meetingTick(new Date(Date.now() + 3600e3));
    expect((await agent('product')).status).toBe('IDLE');
  });

  it('dedupes identical active requests', async () => {
    const a = await M.orch.enqueueJob({ agentId: 'technical', prompt: 'Review the current development backlog.', kind: 'ASK', requestedBy: 'fawwaz' });
    const b = await M.orch.enqueueJob({ agentId: 'technical', prompt: 'Review the current development backlog.', kind: 'ASK', requestedBy: 'fawwaz' });
    expect(b.duplicate).toBe(true); expect(b.job.id).toBe(a.job.id);
  });
});

describe('serverless execution (Vercel)', () => {
  it('claims jobs atomically, re-queues interrupted jobs and returns completed agents to idle', async () => {
    const { db, schema } = M.db; const { eq } = M.drz;
    const { job } = await M.orch.enqueueJob({ agentId: 'operations', prompt: 'Prepare the next partner meeting checklist.', kind: 'DELEGATE', requestedBy: 'chantika' });
    // simulate a function that died mid-run 10 minutes ago
    await db.update(schema.agentJobs).set({ status: 'RUNNING', startedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(schema.agentJobs.id, job.id));
    await M.orch.runJob(job.id);                                   // not QUEUED → must be a no-op
    expect((await M.db.db.select().from(schema.agentJobs).where(eq(schema.agentJobs.id, job.id)))[0].status).toBe('RUNNING');
    await db.update(schema.agents).set({ status: 'COMPLETED', updatedAt: new Date(Date.now() - 60_000) }).where(eq(schema.agents.id, 'finance'));
    const h = await M.orch.housekeeping();
    expect(h.queued).toBe(true);
    expect((await M.db.db.select().from(schema.agentJobs).where(eq(schema.agentJobs.id, job.id)))[0].status).toBe('QUEUED');
    expect((await agent('finance')).status).toBe('IDLE');
    await M.orch.drainQueue(20_000);                               // runs against the test Ollama server
    expect((await M.db.db.select().from(schema.agentJobs).where(eq(schema.agentJobs.id, job.id)))[0].status).not.toBe('QUEUED');
  });
});

describe('Evidence Vault + Project Intelligence (integrated workflow)', () => {
  it('upload → AI extraction with validated citations → human verification → section supported → recommendation → task', async () => {
    const ev = await import('@/lib/evidence/service');
    const intel = await import('@/lib/intel/service');
    const sp = await import('@/lib/agents/orchestrator');
    const { db, schema } = M.db; const { eq } = M.drz;
    await setOllama({ enabled: true, model: 'test-model:1b', baseUrl: mockUrl, rateLimitedUntil: null });
    const chantika = await member('chantika');
    const [s13] = await db.select().from(schema.proposalSections).where(eq(schema.proposalSections.code, '1.3'));
    const e = await ev.createEvidence(chantika, { title: 'Wawancara pemilik', category: 'partner_interview', content: 'Pencatatan penjualan masih manual di buku.\n\nPemilik ingin laporan harian.', collectedAt: '2027-01-05' });
    expect(e.segments.map((x: any) => x.ref)).toEqual(['note ¶1', 'note ¶2']);
    await ev.linkSection(chantika, e.id, s13.id, true);
    let cov = (await ev.coverage()).find((c: any) => c.code === '1.3')!;
    expect(cov.state).toBe('pending');
    // AI extraction through the normal job queue
    const { job } = await sp.enqueueJob({ agentId: 'operations', kind: 'EVIDENCE_EXTRACT', requestedBy: 'chantika', prompt: 'Extract EV', payload: { evidenceId: e.id, prevStatus: 'uploaded' } });
    await db.update(schema.evidence).set({ status: 'processing' }).where(eq(schema.evidence.id, e.id));
    await sp.runJob(job.id);
    const after = await ev.getEvidence(e.id);
    expect(after.status).toBe('extracted');
    expect((after.extraction as any).facts.map((f: any) => f.valid)).toEqual([true, false]);      // invented EV-999 citation is flagged
    expect((after.extraction as any).suggestedSections).toEqual(['1.3']);                           // unknown section 9.9 dropped
    // AI never verifies; a person does
    await expect(ev.setEvidenceStatus(await member('fawwaz'), e.id, 'awaiting_review')).rejects.toThrow();
    await ev.setEvidenceStatus(chantika, e.id, 'awaiting_review');
    await expect(ev.setEvidenceStatus(chantika, e.id, 'rejected', '')).rejects.toThrow(/reason/);
    await ev.setEvidenceStatus(chantika, e.id, 'verified', 'Checked against the recording');
    cov = (await ev.coverage()).find((c: any) => c.code === '1.3')!;
    expect(cov.state).toBe('supported');
    const audit = await db.select().from(schema.evidenceEvents).where(eq(schema.evidenceEvents.evidenceId, e.id));
    expect(audit.map((a: any) => a.action)).toEqual(expect.arrayContaining(['created', 'linked', 'ai_extracted', 'verified']));
    // Project Intelligence now recommends drafting 1.3 (owner chantika), citing the verified evidence
    const recs = await intel.generateNextActions('chantika');
    const draft = recs.find((r: any) => r.key === 'draft:1.3')!;
    expect(draft).toBeTruthy();
    expect(draft.evidence).toContain(`EV-${String(e.id).padStart(3, '0')}`);
    const [saved] = await db.select().from(schema.recommendations).where(eq(schema.recommendations.ruleKey, 'draft:1.3'));
    // someone else cannot decide it; the leader can convert it into a task
    await expect(intel.decideRecommendation(await member('dian'), saved.id, 'convert')).rejects.toThrow();
    const t: any = await intel.decideRecommendation(await member('fauzan'), saved.id, 'convert', { dueDate: '2027-01-20' });
    expect(t.title).toContain('1.3'); expect(t.ownerMemberId).toBe('chantika');
    const [rec2] = await db.select().from(schema.recommendations).where(eq(schema.recommendations.id, saved.id));
    expect(rec2.status).toBe('converted');
  });

  it('dependencies are leader-only and never circular; briefings use real records', async () => {
    const intel = await import('@/lib/intel/service');
    const core = await import('@/lib/services/core');
    const a = await core.createTask(await member('fauzan'), { title: 'Interview partner', ownerMemberId: 'chantika', dueDate: '2027-01-08' });
    const b = await core.createTask(await member('fauzan'), { title: 'Write section 1.3', ownerMemberId: 'chantika', dueDate: '2027-01-05' });
    await expect(intel.setDependencies(await member('chantika'), b.id, [a.id])).rejects.toThrow(/team leader/);
    await intel.setDependencies(await member('fauzan'), b.id, [a.id]);
    await expect(intel.setDependencies(await member('fauzan'), a.id, [b.id])).rejects.toThrow(/circular/);
    const snap = await intel.intelSnapshot('2027-01-04');
    expect(snap.riskOf(b.id).reasons.join()).toContain(`TASK-${String(a.id).padStart(3, '0')}`);
    const facts = await intel.briefingFacts('chantika');
    expect(JSON.stringify(facts)).toContain('Write section 1.3');
    const text = intel.renderBriefing(facts);
    expect(text).toContain('Chantika');
  });
});

describe('proposal & audit', () => {
  it('keeps version history and only lets owners edit', async () => {
    const s = (await M.db.db.select().from(M.db.schema.proposalSections).where(M.drz.eq(M.db.schema.proposalSections.code, '4.1')))[0];
    const core = await import('@/lib/services/core');
    await expect(core.updateSection(await member('fawwaz'), s.id, { content: 'x' })).rejects.toThrow();
    await core.updateSection(await member('dian'), s.id, { content: 'Draft v1', status: 'drafting' });
    await core.updateSection(await member('dian'), s.id, { content: 'Draft v2' });
    const v = await core.sectionVersions(s.id);
    expect(v[0].content).toBe('Draft v1');
    expect((await core.proposalProgress()).counts.drafting).toBe(1);
    const logs = await M.db.db.select().from(M.db.schema.activityLogs);
    expect(logs.some((l: any) => l.action === 'proposal.update')).toBe(true);
  });
});

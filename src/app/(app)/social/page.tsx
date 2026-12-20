import Link from 'next/link';
import { inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { listSocial, SOCIAL_STATUSES } from '@/lib/services/domains';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { WorkflowSteps } from '@/components/guide/WorkflowSteps';
import { StatusLegend } from '@/components/guide/StatusLegend';
import { SocialStatusBadge } from '@/components/guide/StatusBadge';
import { SOCIAL_STATUSES_HELP } from '@/lib/guide/content';
import { WORKFLOWS } from '@/lib/exec/workflows';
import { addSocialAction, socialStatusAction } from '../actions';
import { socialMediaAction, startWorkflowAction } from '../actions3';
import { fmtDate } from '@/lib/util';

export const dynamic = 'force-dynamic';

const AGENT_NAME: Record<string, string> = { coordinator: 'Lumi', product: 'Nara', operations: 'Raka', finance: 'Sena', technical: 'Bima' };
const STATUS_LABEL: Record<string, string> = Object.fromEntries(SOCIAL_STATUSES_HELP.map((s) => [s.key, s.label]));
const PLATFORMS = ['instagram', 'tiktok', 'youtube', 'facebook', 'other'];
const FORMATS = ['post', 'reel', 'story', 'carousel', 'video'];

const SOCIAL_STEPS = [
  { title: 'Ide', text: 'Tentukan topik dan tujuan konten.' },
  { title: 'Caption', text: 'Tulis judul dan caption yang jelas.' },
  { title: 'Gambar / Reel', text: 'Buat atau lampirkan media, lalu periksa pratinjaunya.' },
  { title: 'Draf', text: 'Konten tersimpan sebagai draf, belum terbit.' },
  { title: 'Review', text: 'Anggota tim memeriksa isi dan medianya.' },
  { title: 'Persetujuan', text: 'Ketua tim / operasional menyetujui.' },
  { title: 'Terbit', text: 'Dipublikasikan lewat API resmi atau ditandai terbit dengan tautan.' },
] as const;

function creator(by: string | null) {
  const m = /^agent:(\w+):exec:(\d+):/.exec(by ?? '');
  if (m) return `Draf AI · ${AGENT_NAME[m[1]] ?? m[1]} · EXEC-${m[2].padStart(3, '0')} — periksa dulu sebelum dipakai`;
  const raw = by?.replace(/^member:/, '') ?? '';
  return raw ? `Dibuat oleh ${raw}` : 'Pembuat tidak tercatat';
}

export default async function SocialPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const me = await requireMember();
  const items = await listSocial();
  const idsOf = (c: (typeof items)[number]) => (c.mediaArtifactIds?.length ? c.mediaArtifactIds : c.mediaArtifactId ? [c.mediaArtifactId] : []);
  const allIds = [...new Set(items.flatMap(idsOf))];
  const arts = allIds.length
    ? await db.select({ id: schema.artifacts.id, kind: schema.artifacts.kind, verified: schema.artifacts.verified, meta: schema.artifacts.meta }).from(schema.artifacts).where(inArray(schema.artifacts.id, allIds))
    : [];
  const artOf = new Map(arts.map((a) => [a.id, a]));

  const month = (await searchParams).month ?? new Date().toISOString().slice(0, 7);
  const [y, mo] = month.split('-').map(Number);
  const first = new Date(y, mo - 1, 1);
  const days = new Date(y, mo, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const prev = new Date(y, mo - 2, 1).toISOString().slice(0, 7);
  const next = new Date(y, mo, 1).toISOString().slice(0, 7);

  const w = can(me, 'social.write');
  const approve = can(me, 'social.approve');
  const canRunWorkflow = me.id === 'chantika' || me.role === 'ADMIN';
  const studioWorkflow = WORKFLOWS.find((x) => x.id === 'ops.weekly_instagram');

  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader
        title="Media Sosial"
        subtitle="Dari ide dan caption, gambar/Reel, draf, review, persetujuan, sampai terbit — tidak ada yang dipublikasikan tanpa persetujuan manusia."
      />
      <PageIntro module="social" />

      {/* ---------------------------------------------------------------- Studio */}
      <section id="studio" className="mb-5 scroll-mt-20">
        <Card title="Studio Konten — alur kerja konten media sosial">
          <div className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
            <div>
              <WorkflowSteps steps={SOCIAL_STEPS} title="Alur konten dari ide sampai terbit" />
              <div className="mt-3 grid gap-2 text-xs leading-relaxed text-white/60 sm:grid-cols-2">
                <p><b className="text-white/80">Caption</b> adalah teks yang menyertai konten. Tulis manfaat, fakta dari data tim, dan ajakan yang jelas.</p>
                <p><b className="text-white/80">Gambar</b> untuk feed (JPG/PNG). <b className="text-white/80">Carousel</b> berisi 2–10 gambar. <b className="text-white/80">Reel</b> adalah video MP4 vertikal.</p>
                <p><b className="text-white/80">Draf</b> belum boleh terbit. Status <b>Review</b> berarti siap diperiksa anggota tim.</p>
                <p><b className="text-white/80">Persetujuan</b> hanya bisa diberikan anggota berwenang. Setelah disetujui, konten dapat diterbitkan lewat API resmi Instagram atau ditandai terbit dengan tautan publikasinya.</p>
              </div>
              <p className="mt-2 rounded-lg bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-200/85">
                Bila pembuatan gambar atau video gagal, sistem menampilkan pesan kegagalan dan tidak pernah menampilkan media palsu. Periksa halaman <Link href="/executions" className="text-sky-300 hover:underline">Pekerjaan AI</Link> untuk melihat langkah yang gagal.
              </p>
            </div>

            {studioWorkflow && (
              <div className="rounded-xl border border-brand-400/25 bg-brand-500/[0.06] p-4">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-brand-300">Workflow siap pakai</div>
                <h3 className="mt-1 text-base font-semibold text-white">{studioWorkflow.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-white/70">{studioWorkflow.description}</p>
                <ul className="mt-2 space-y-0.5 text-xs text-white/60">
                  {studioWorkflow.deliverables.map((d) => <li key={d}>• {d}</li>)}
                </ul>
                <div className="mt-3">
                  {canRunWorkflow ? (
                    <ActionForm action={startWorkflowAction} className="space-y-2" resetOnSuccess={false}>
                      <input type="hidden" name="workflowId" value={studioWorkflow.id} />
                      <button className="btn w-full text-sm">Jalankan workflow konten mingguan</button>
                      <p className="text-[11px] leading-relaxed text-white/45">Kamu akan diarahkan ke halaman pekerjaan AI untuk memantau prosesnya. Hasil akhirnya muncul di daftar konten di bawah sebagai 2 draf.</p>
                    </ActionForm>
                  ) : (
                    <p className="rounded-lg bg-black/20 p-2 text-xs leading-relaxed text-white/60">
                      Workflow ini dijalankan oleh <b>Chantika (Operasional)</b> atau ketua tim. Kamu tetap bisa menambah konten manual di panel “Buat konten baru” dan memeriksa pratinjau di daftar konten.
                    </p>
                  )}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-amber-200/75">Workflow ini tidak pernah memublikasikan konten. Publikasi selalu menunggu persetujuan manusia.</p>
                <Link href="/guide#social" className="mt-2 inline-block text-xs text-sky-300 hover:underline">Pelajari langkahnya di Panduan →</Link>
              </div>
            )}
          </div>
          <div className="mt-4">
            <StatusLegend items={SOCIAL_STATUSES_HELP} title="Arti status konten" compact />
          </div>
        </Card>
      </section>

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <Card
          title={`Kalender konten — ${first.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}`}
          actions={
            <div className="flex gap-2 text-xs">
              <a className="text-sky-300 hover:underline" href={`?month=${prev}#studio`}>← Bulan sebelumnya</a>
              <a className="text-sky-300 hover:underline" href={`?month=${next}#studio`}>Bulan berikutnya →</a>
            </div>
          }
        >
          <div className="grid grid-cols-7 gap-1 text-xs">
            {['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((d) => <div key={d} className="p-1 text-center text-white/40">{d}</div>)}
            {Array.from({ length: lead }).map((_, i) => <div key={'e' + i} />)}
            {Array.from({ length: days }).map((_, i) => {
              const day = `${month}-${String(i + 1).padStart(2, '0')}`;
              const list = items.filter((c) => c.scheduledAt === day);
              return (
                <div key={day} className="min-h-[70px] rounded-lg bg-white/[0.03] p-1">
                  <div className="text-white/40">{i + 1}</div>
                  {list.map((c) => (
                    <a key={c.id} href={`#konten-${c.id}`} className="mt-0.5 block truncate rounded bg-brand-500/25 px-1 text-[10px] hover:bg-brand-500/40" title={`${c.title} — ${STATUS_LABEL[c.status] ?? c.status}`}>
                      {c.title}
                    </a>
                  ))}
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-white/40">Tanggal di kalender adalah rencana tayang yang kamu isi sendiri; aplikasi tidak menjadwalkan publikasi otomatis.</p>
        </Card>

        {w ? (
          <Card title="Buat konten baru" className="scroll-mt-24">
            <div id="form-konten" className="scroll-mt-24" />
            <ActionForm action={addSocialAction} className="space-y-2" resetOnSuccess={false}>
              <Field label="Judul konten"><input className="input" name="title" required placeholder="Mis. Perkembangan kegiatan minggu ini" /></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Platform">
                  <select className="input" name="platform">{PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}</select>
                </Field>
                <Field label="Format">
                  <select className="input" name="format">{FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}</select>
                </Field>
              </div>
              <Field label="Caption / ide awal"><textarea className="input" name="caption" rows={4} placeholder="Tulis caption, atau ide singkat kontennya…" /></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Status awal">
                  <select className="input" name="status">
                    <option value="idea">Ide — belum ada caption/media</option>
                    <option value="draft">Draf — sudah disiapkan, belum diperiksa</option>
                    <option value="review">Review — siap diperiksa tim</option>
                  </select>
                </Field>
                <Field label="Rencana tanggal tayang"><input className="input" type="date" name="scheduledAt" /></Field>
              </div>
              <Submit className="w-full">Tambah konten</Submit>
              <p className="text-[11px] leading-relaxed text-white/45">Setelah ditambahkan, unggah gambar/video atau jalankan workflow konten mingguan di Studio Konten.</p>
            </ActionForm>
          </Card>
        ) : (
          <Card title="Buat konten baru">
            <p className="text-sm leading-relaxed text-white/55">
              Konten media sosial dikelola oleh <b>Chantika (Operasional)</b> dan ketua tim. Kamu tetap bisa melihat kalender, membaca pratinjau, dan memantau status konten di halaman ini.
            </p>
            <Link href="/guide#social" className="mt-3 inline-block text-xs text-sky-300 hover:underline">Baca panduan Media Sosial →</Link>
          </Card>
        )}
      </div>

      {/* ---------------------------------------------------------------- Pipeline */}
      <section className="mt-4">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white/90">Daftar konten & pratinjau ({items.length})</h2>
            <p className="mt-0.5 text-xs text-white/45">Ide → Draf → Review → Disetujui → Terbit. Periksa pratinjau sebelum menyetujui.</p>
          </div>
          {w && items.length > 0 && <a href="#form-konten" className="btn-ghost text-xs">+ Tambah konten</a>}
        </div>

        <div className="mb-3 rounded-xl border border-white/10 bg-black/10 p-3 text-[11px] leading-relaxed text-white/50">
          <b className="text-white/70">Cara memakai:</b> {approve ? 'Sebagai penyetuju, kamu bisa mengubah status ke Disetujui, lalu ke Terbit setelah ada tautan publikasi atau setelah publikasi API berhasil.' : 'Kamu dapat mengubah status menjadi Ide, Draf, atau Review. Persetujuan dan penandaan Terbit hanya dapat dilakukan ketua tim atau operasional.'}{' '}
          {w ? 'Lampirkan gambar/video lewat panel di setiap konten. Untuk publikasi lewat API resmi Instagram, tekan “Minta izin publikasi via API” — permintaan masuk ke halaman Persetujuan dan tidak langsung mengirim apa pun.' : 'Hubungi Chantika atau ketua tim bila ada konten yang perlu diperbarui.'}
        </div>

        {items.length === 0 ? (
          <Empty
            title="Belum ada konten media sosial"
            action={w ? <a href="#form-konten" className="btn text-xs">Tambah konten pertama</a> : <Link href="/guide#social" className="btn text-xs">Baca panduan Media Sosial</Link>}
          >
            Mulai dengan menulis judul dan caption di panel “Buat konten baru”, atau jalankan workflow konten Instagram mingguan di Studio Konten untuk membuat gambar dan Reel beserta 2 draf.
          </Empty>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {items.map((c) => {
              const ids = idsOf(c);
              const media = ids.map((id) => ({ id, art: artOf.get(id) })).filter((x) => x.art);
              const missingMedia = ids.length - media.length;
              const aiGenerated = media.some((x) => (x.art?.meta as any)?.aiGenerated);
              const aiParts = media.map((x) => (x.art?.meta as any)?.aiParts).find(Boolean);
              const allVerified = media.length > 0 && media.every((x) => x.art?.verified);
              return (
                <article key={c.id} id={`konten-${c.id}`} className="card scroll-mt-24">
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-white">{c.title}</h3>
                      <div className="mt-0.5 text-[11px] text-white/45">{c.platform} · {c.format} · {c.scheduledAt ? fmtDate(c.scheduledAt) : 'tanpa tanggal tayang'}</div>
                    </div>
                    <SocialStatusBadge status={c.status} />
                  </div>
                  <div className="mt-1 text-[11px] text-white/40">{creator(c.createdBy)}{c.approvedBy ? ` · disetujui ${c.approvedBy}` : ''}</div>

                  {/* Media previews — only real, existing artifacts are shown */}
                  {media.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {media.map(({ id, art }) => {
                        const src = `/api/artifacts/${id}?inline=1`;
                        return art?.kind === 'mp4'
                          ? <video key={id} src={src} controls preload="metadata" playsInline className="max-h-64 w-full rounded-lg border border-white/10 bg-black/40" />
                          // eslint-disable-next-line @next/next/no-img-element
                          : <a key={id} href={src} target="_blank" rel="noreferrer" className="block"><img src={src} alt={`Pratinjau ${c.title} (ART-${id})`} loading="lazy" className="max-h-52 rounded-lg border border-white/10 object-contain" /></a>;
                      })}
                    </div>
                  )}
                  {ids.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-white/50">
                      {aiGenerated && <Badge tone="violet">AI-generated</Badge>}
                      {aiGenerated && <span>{aiParts === 'text+background' ? 'teks + latar AI' : 'teks AI, latar template'}</span>}
                      {media.length > 0 && (allVerified ? <Badge tone="green">file terverifikasi</Badge> : <Badge tone="amber">belum terverifikasi</Badge>)}
                      {media.length > 0 && !allVerified && <span>periksa ulang sebelum dipakai</span>}
                      {c.mediaArtifactIds && c.mediaArtifactIds.length >= 2 && <span>· carousel {c.mediaArtifactIds.length} gambar</span>}
                      {missingMedia > 0 && <span className="text-rose-300">· {missingMedia} file media tidak ditemukan</span>}
                    </div>
                  )}
                  {ids.length === 0 && <div className="mt-3 rounded-lg border border-dashed border-white/10 p-3 text-xs text-white/40">Belum ada gambar atau video untuk konten ini.</div>}

                  {c.caption && <p className="mt-3 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/20 p-2 text-xs leading-relaxed text-white/70">{c.caption}</p>}
                  {c.publishedUrl && (
                    <p className="mt-2 text-xs"><a className="text-sky-300 hover:underline" href={c.publishedUrl} target="_blank" rel="noreferrer">Buka tautan publikasi ↗</a></p>
                  )}
                  {c.status === 'published' && !c.publishedUrl && <p className="mt-2 text-[11px] text-amber-200/75">Ditandai terbit tanpa tautan publikasi.</p>}
                  {c.status === 'approved' && <p className="mt-2 text-[11px] text-emerald-300/80">Sudah disetujui manusia. Belum terbit sampai dipublikasikan atau ditandai terbit dengan tautan.</p>}

                  {w && (
                    <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
                      <div>
                        <div className="label">Ubah status</div>
                        <ActionForm action={socialStatusAction} resetOnSuccess={false} className="flex flex-col gap-1.5">
                          <input type="hidden" name="id" value={c.id} />
                          <select className="input py-1 text-xs" name="status" defaultValue={c.status}>
                            {SOCIAL_STATUSES.filter((s) => approve || !['approved', 'published'].includes(s)).map((s) => (
                              <option key={s} value={s}>{STATUS_LABEL[s] ?? s} ({s})</option>
                            ))}
                          </select>
                          <input className="input py-1 text-xs" name="url" placeholder="Tautan publikasi (wajib untuk status Terbit)" defaultValue={c.publishedUrl ?? ''} />
                          <button className="btn-ghost w-full py-1 text-xs">Simpan status</button>
                        </ActionForm>
                        {!approve && <p className="mt-1 text-[11px] leading-relaxed text-white/40">Pilihan “Disetujui” dan “Terbit” hanya untuk ketua tim atau operasional.</p>}
                        {approve && <p className="mt-1 text-[11px] leading-relaxed text-white/40">Status “Terbit” membutuhkan status sebelumnya “Disetujui” dan tautan publikasi.</p>}
                      </div>

                      {c.platform === 'instagram' && !c.publishedUrl && (
                        <div className="space-y-2">
                          <div>
                            <div className="label">Lampirkan gambar / video manual</div>
                            <ActionForm action={socialMediaAction} className="flex flex-col gap-1.5" resetOnSuccess={false}>
                              <input type="hidden" name="contentId" value={c.id} />
                              <input type="hidden" name="op" value="attach" />
                              <input type="file" name="file" accept=".jpg,.jpeg,.png,.webp,.mp4" multiple className="text-[11px] text-white/60" required />
                              <button className="btn-ghost py-1 text-xs">Lampirkan media</button>
                              <p className="text-[11px] leading-relaxed text-white/40">JPG/PNG/WEBP atau MP4, maksimal 10 file (2 gambar atau lebih menjadi carousel). Hasil unggahan manual belum terverifikasi AI.</p>
                            </ActionForm>
                          </div>
                          {c.mediaArtifactId && (
                            <ActionForm action={socialMediaAction} confirm="Ajukan permintaan publikasi ke halaman Persetujuan? Konten baru dikirim setelah disetujui manusia.">
                              <input type="hidden" name="contentId" value={c.id} />
                              <input type="hidden" name="op" value="publish" />
                              <button className="btn-ghost w-full py-1 text-xs text-amber-300">Minta izin publikasi via API Instagram</button>
                            </ActionForm>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

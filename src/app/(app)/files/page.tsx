import Link from 'next/link';
import { desc, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { artCode } from '@/lib/files';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { PageIntro } from '@/components/guide/PageIntro';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';

const GROUPS: { id: string; label: string; kinds: string[] }[] = [
  { id: 'all', label: 'Semua', kinds: [] },
  { id: 'documents', label: 'Dokumen', kinds: ['docx', 'pdf', 'md', 'txt', 'doc'] },
  { id: 'spreadsheets', label: 'Excel', kinds: ['xlsx', 'csv', 'xls'] },
  { id: 'images', label: 'Gambar', kinds: ['png', 'jpg', 'jpeg', 'webp'] },
  { id: 'videos', label: 'Video', kinds: ['mp4'] },
  { id: 'others', label: 'Lainnya', kinds: ['pptx', 'zip', 'json'] },
];
const KIND_LABEL: Record<string, string> = { docx: 'Word', pdf: 'PDF', md: 'Markdown', txt: 'Teks', doc: 'Word lama', xlsx: 'Excel', csv: 'CSV', xls: 'Excel lama', png: 'Gambar', jpg: 'Gambar', jpeg: 'Gambar', webp: 'Gambar', mp4: 'Video', pptx: 'Presentasi', zip: 'Arsip', json: 'Data' };
const kb = (n: number) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

export default async function FilesPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  await requireMember();
  const sp = await searchParams;
  const group = GROUPS.find((g) => g.id === sp.kind) ?? GROUPS[0];
  const rows = await db.select().from(schema.artifacts)
    .where(group.kinds.length ? inArray(schema.artifacts.kind, group.kinds) : undefined)
    .orderBy(desc(schema.artifacts.id)).limit(200);
  return (
    <div className="p-4 md:p-6">
      <PageHeader title="Semua File" subtitle="Dokumen, Excel, gambar, dan video yang diunggah atau dihasilkan AI." />
      <PageIntro module="files" defaultOpen />

      <div className="mb-4 flex flex-wrap gap-1.5">
        {GROUPS.map((g) => (
          <Link key={g.id} href={g.id === 'all' ? '/files' : `/files?kind=${g.id}`}
            className={`rounded-lg px-3 py-1.5 text-xs ${group.id === g.id ? 'bg-brand-500/25 text-white' : 'bg-white/5 text-white/60 hover:bg-white/10'}`}>
            {g.label}
          </Link>
        ))}
      </div>

      <Card title={`${group.label} (${rows.length})`}>
        {rows.length ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((a) => {
              const isImg = ['png', 'jpg', 'jpeg', 'webp'].includes(a.kind);
              const isVid = a.kind === 'mp4';
              return (
                <div key={a.id} className="flex min-w-0 flex-col rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  {isImg && (
                    <a href={`/api/artifacts/${a.id}?inline=1`} target="_blank" rel="noreferrer" className="mb-2 block overflow-hidden rounded-lg border border-white/10 bg-black/20">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/artifacts/${a.id}?inline=1`} alt={a.title} loading="lazy" className="h-36 w-full object-cover" />
                    </a>
                  )}
                  {isVid && (
                    <video src={`/api/artifacts/${a.id}?inline=1`} controls preload="metadata" playsInline className="mb-2 h-44 w-full rounded-lg border border-white/10 bg-black" />
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] text-white/40">{artCode(a.id)}</span>
                    <Badge tone="gray">{KIND_LABEL[a.kind] ?? a.kind}</Badge>
                    {a.source === 'generated' && <Badge tone={a.verified ? 'green' : 'amber'}>{a.verified ? 'terverifikasi' : 'belum diverifikasi'}</Badge>}
                    {(a.meta as any)?.aiGenerated && <Badge tone="violet">AI-generated</Badge>}
                  </div>
                  <a href={`/api/artifacts/${a.id}`} className="mt-1 truncate text-sm font-medium text-sky-300 hover:underline">{a.fileName}</a>
                  <div className="mt-0.5 text-xs text-white/45">{a.title}</div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-white/40">
                    <span>{kb(a.size)}</span>
                    <span>v{a.version}</span>
                    <span>{fmtDateTime(a.createdAt)}</span>
                    {a.executionId ? <Link className="text-sky-300" href={`/executions/${a.executionId}`}>lihat prosesnya</Link> : <span>oleh {a.agentId ?? a.createdBy ?? a.source}</span>}
                  </div>
                  <div className="mt-2 flex gap-2">
                    <a href={`/api/artifacts/${a.id}`} className="btn-ghost px-2 py-1 text-xs">Unduh</a>
                    {['pdf', 'txt', 'md', 'png', 'jpg', 'webp', 'mp4'].includes(a.kind) && <a href={`/api/artifacts/${a.id}?inline=1`} target="_blank" rel="noreferrer" className="btn-ghost px-2 py-1 text-xs">Pratinjau</a>}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <Empty
            title={group.id === 'all' ? 'Belum ada file' : `Belum ada file jenis ${group.label.toLowerCase()}`}
            action={<Link href="/documents" className="btn text-xs">Buat dokumen dengan AI</Link>}
          >
            File yang diunggah atau dibuat AI akan muncul di sini beserta status verifikasinya.
          </Empty>
        )}
      </Card>
    </div>
  );
}

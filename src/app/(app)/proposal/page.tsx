import Link from 'next/link';
import { listMembers, listSections, proposalProgress } from '@/lib/services/core';
import { coverage } from '@/lib/evidence/service';
import { Badge, Card, PageHeader, Progress } from '@/components/ui';
import { LiveRefresh } from '@/components/LiveRefresh';
import { PageIntro } from '@/components/guide/PageIntro';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
export default async function ProposalPage() {
  const [sections, members, prog, cov] = await Promise.all([listSections(), listMembers(), proposalProgress(), coverage()]);
  const chapters = [...new Set(sections.map((s) => s.chapter))];
  const name = (id: string | null) => members.find((m) => m.id === id)?.fullName ?? '—';
  return (
    <div className="p-4 md:p-6">
      <LiveRefresh />
      <PageHeader title="Proposal" subtitle="Struktur mengikuti template proposal PKM-PI. Isi ditulis oleh tim — tidak ada yang diisi otomatis." />
      <PageIntro module="proposal" />
      <Card className="mb-4">
        <div className="mb-2 flex justify-between text-sm"><span>Progres tertimbang</span><span>{prog.percent}%</span></div>
        <Progress value={prog.percent} />
        <p className="mt-2 text-xs text-white/45">Klik judul bagian untuk menulis atau mengubah isinya. Status bukti di kolom “Bukti” dihitung dari menu <Link href="/evidence" className="text-sky-300 hover:underline">Bukti Pendukung</Link>.</p>
      </Card>
      <div className="space-y-4">
        {chapters.map((ch) => {
          const list = sections.filter((s) => s.chapter === ch);
          return (
            <Card key={ch} title={`BAB ${ch} — ${list[0].chapterTitle}`}>
              <div className="overflow-x-auto"><table className="tbl">
                <thead><tr><th>Code</th><th>Section</th><th>Owner</th><th>Status</th><th>Evidence</th><th>Words</th><th>Updated</th></tr></thead>
                <tbody>{list.map((s) => (
                  <tr key={s.id}>
                    <td className="font-mono text-xs">{s.code}</td>
                    <td><Link className="text-sky-300 hover:underline" href={`/proposal/${s.code}`}>{s.title}</Link></td>
                    <td className="text-white/70">{name(s.ownerMemberId)}</td>
                    <td><Badge>{s.status}</Badge></td>
                    <td>{(() => { const c = cov.find((x) => x.sectionId === s.id); return <Link href="/evidence"><Badge tone={c?.state === 'supported' ? 'green' : c?.state === 'pending' ? 'amber' : 'gray'}>{c?.state === 'supported' ? `verified ${c.verified}` : c?.state === 'pending' ? 'unverified' : 'none'}</Badge></Link>; })()}</td>
                    <td>{s.content.trim() ? s.content.trim().split(/\s+/).length : 0}</td>
                    <td className="text-xs text-white/45">{s.updatedBy ? fmtDateTime(s.updatedAt) : '—'}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

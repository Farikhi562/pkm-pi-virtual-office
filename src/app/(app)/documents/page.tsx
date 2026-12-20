import Link from 'next/link';
import { desc, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requireMember } from '@/lib/auth';
import { artCode } from '@/lib/files';
import { ActionForm, Submit } from '@/components/ActionForm';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { PageIntro } from '@/components/guide/PageIntro';
import { assignWorkAction } from '../actions3';
import { fmtDateTime } from '@/lib/util';

export const dynamic = 'force-dynamic';
const DOC_KINDS = ['docx', 'pdf', 'md', 'txt', 'doc'];

export default async function DocumentsPage() {
  await requireMember();
  const docs = await db.select().from(schema.artifacts).where(inArray(schema.artifacts.kind, DOC_KINDS)).orderBy(desc(schema.artifacts.id)).limit(100);
  return (
    <div className="p-4 md:p-6">
      <PageHeader title="Dokumen" subtitle="Dokumen tim yang bisa diunduh, dan tempat meminta AI menulis dokumen baru." />
      <PageIntro module="documents" defaultOpen />

      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Card title={`Dokumen (${docs.length})`}>
          {docs.length ? (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>ID</th><th>Nama file</th><th>Jenis</th><th>Sumber</th><th>Status</th><th>Dibuat</th><th></th></tr></thead>
                <tbody>
                  {docs.map((a) => (
                    <tr key={a.id}>
                      <td className="font-mono text-xs"><a className="text-sky-300" href={`/api/artifacts/${a.id}`}>{artCode(a.id)}</a></td>
                      <td><a className="text-sky-300 hover:underline" href={`/api/artifacts/${a.id}`}>{a.fileName}</a><div className="text-xs text-white/40">{a.title}</div></td>
                      <td><Badge tone="gray">{a.kind}</Badge></td>
                      <td className="text-xs">
                        {a.executionId ? <Link className="text-sky-300" href={`/executions/${a.executionId}`}>Pekerjaan AI</Link> : <span>{a.source}</span>}
                        {a.agentId ? <div className="text-white/40">{a.agentId}</div> : null}
                      </td>
                      <td><Badge tone={a.verified ? 'green' : 'amber'}>{a.verified ? 'terverifikasi' : 'belum diverifikasi'}</Badge></td>
                      <td className="text-xs text-white/45">{fmtDateTime(a.createdAt)}</td>
                      <td><a className="btn-ghost whitespace-nowrap px-2 py-1 text-xs" href={`/api/artifacts/${a.id}`}>Unduh</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              title="Belum ada dokumen"
              action={<a href="#buat-dokumen" className="btn text-xs">Buat dokumen dengan AI</a>}
            >
              Mulai dengan membuat laporan, notulen rapat, atau ringkasan menggunakan AI. Hasilnya berupa file Word/PDF yang bisa diunduh.
            </Empty>
          )}
        </Card>

        <div className="space-y-4">
          <Card title="Buat dokumen dengan AI" className="scroll-mt-20" >
            <div id="buat-dokumen" />
            <p className="mb-2 text-xs leading-relaxed text-white/50">
              Tulis instruksi yang jelas: dokumen apa, untuk keperluan apa, dan data mana yang dipakai. Lumi akan membuat rencana,
              menulis isi, membuat file, lalu memeriksanya. Prosesnya bisa dipantau di halaman Pekerjaan AI.
            </p>
            <ActionForm action={assignWorkAction} className="space-y-2">
              <input type="hidden" name="agentId" value="coordinator" />
              <Field label="Instruksi">
                <textarea className="input" name="instruction" rows={6} minLength={10} required placeholder="Contoh: Buat laporan kegiatan tim PKM-PI minggu ini dari catatan rapat dan tugas yang sudah selesai. Sertakan bagian capaian, kendala, dan rencana minggu depan." />
              </Field>
              <Submit className="w-full">Minta Lumi membuat dokumen</Submit>
            </ActionForm>
            <div className="mt-3 space-y-1 text-[11px] text-white/45">
              <div className="font-medium text-white/60">Contoh instruksi:</div>
              <div className="rounded bg-white/[0.03] p-1.5">“Buat notulen rapat mingguan dari catatan rapat 7 hari terakhir.”</div>
              <div className="rounded bg-white/[0.03] p-1.5">“Buat ringkasan progres proposal berdasarkan data tugas dan bukti terbaru.”</div>
              <div className="rounded bg-white/[0.03] p-1.5">“Buat laporan anggaran vs realisasi bulan ini.”</div>
            </div>
            <p className="mt-2 text-[11px] text-white/35">
              Setelah dikirim, kamu diarahkan ke halaman pekerjaan AI. Jika gagal, status dan pesan yang bisa dipahami akan ditampilkan — tidak ada file palsu.
            </p>
          </Card>
          <Card title="Butuh template khusus?">
            <p className="text-xs leading-relaxed text-white/55">
              Workflow divisi (review proposal, laporan mitra, laporan keuangan, laporan teknis, konten Instagram) tersedia di halaman Pekerjaan AI.
              Workflow hanya bisa dijalankan oleh pemiliknya atau ketua tim.
            </p>
            <Link href="/executions" className="mt-2 inline-block text-xs text-sky-300 hover:underline">Buka workflow divisi →</Link>
          </Card>
        </div>
      </div>
    </div>
  );
}

import Link from 'next/link';
import { ArrowRight, BookOpen, Bot, HelpCircle, Sparkles } from 'lucide-react';
import { requireMember } from '@/lib/auth';
import { PageHeader, Card } from '@/components/ui';
import { PageIntro } from '@/components/guide/PageIntro';
import { WorkflowSteps } from '@/components/guide/WorkflowSteps';
import { StatusLegend } from '@/components/guide/StatusLegend';
import { OnboardingReplay } from '@/components/guide/OnboardingReplay';
import { AGENT_GUIDES, FAQ, GUIDE_GROUPS, MODULES, QUICK_START, SOCIAL_STATUSES_HELP } from '@/lib/guide/content';

export const dynamic = 'force-dynamic';

const TERMS = [
  ['AI Agent', 'Asisten AI dengan peran tertentu (Raka, Lumi, Nara, Sena, Bima). Mereka membaca data yang diizinkan dan menjalankan tool.'],
  ['Task / Tugas', 'Pekerjaan yang dicatat dengan penanggung jawab, tenggat, dan status. Bisa dibuat manusia atau AI.'],
  ['Execution / Pekerjaan AI', 'Satu permintaan ke AI yang dijalankan bertahap: rencana → langkah → file → verifikasi.'],
  ['Artifact / File', 'Hasil nyata yang bisa diunduh: dokumen Word/PDF, Excel, gambar JPG/PNG, video MP4.'],
  ['Knowledge Base', 'Kumpulan panduan resmi dan dokumen tim yang menjadi sumber jawaban AI, lengkap dengan rujukan halaman.'],
  ['Social Media', 'Alur konten: ide → caption → media → draft → review → approval → publikasi.'],
  ['Approval / Persetujuan', 'Keputusan manusia sebelum AI mengubah keuangan, mengirim pesan ke luar, atau memublikasikan konten.'],
];

export default async function GuidePage() {
  await requireMember();
  return (
    <div className="p-4 md:p-6">
      <PageHeader
        title="Panduan Penggunaan"
        subtitle="Semua yang perlu kamu tahu untuk memakai Virtual Office — tanpa istilah teknis."
        actions={<OnboardingReplay />}
      />

      <PageIntro module="guide" />

      <Card className="mb-5" title={<span className="flex items-center gap-2"><BookOpen size={15} /> Daftar isi</span>}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {GUIDE_GROUPS.map((g) => (
            <div key={g.id}>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-white/40">{g.label}</div>
              <ul className="space-y-1">
                {Object.values(MODULES).filter((m) => m.group === g.id).map((m) => (
                  <li key={m.key}><a href={`#${m.key}`} className="text-sm text-sky-300 hover:underline">{m.nav}</a></li>
                ))}
              </ul>
            </div>
          ))}
          <div className="sm:col-span-2 lg:col-span-4">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-white/40">Bagian penting</div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <a href="#istilah" className="text-sky-300 hover:underline">Istilah dasar</a>
              <a href="#alur-ai" className="text-sky-300 hover:underline">Cara AI bekerja & arti status</a>
              <a href="#agen" className="text-sky-300 hover:underline">Kenali asisten AI</a>
              <a href="#mulai-cepat" className="text-sky-300 hover:underline">Mulai cepat</a>
              <a href="#faq" className="text-sky-300 hover:underline">FAQ</a>
            </div>
          </div>
        </div>
      </Card>

      <section id="istilah" className="mb-5 scroll-mt-20">
        <h2 className="mb-2 text-base font-semibold text-white">Kenali istilahnya dulu</h2>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {TERMS.map(([term, def]) => (
            <div key={term} className="card">
              <div className="text-sm font-semibold text-white">{term}</div>
              <p className="mt-1 text-sm leading-relaxed text-white/65">{def}</p>
            </div>
          ))}
          <div className="card border-brand-400/25 bg-brand-500/[0.06]">
            <div className="text-sm font-semibold text-white">Raka atau Lumi?</div>
            <p className="mt-1 text-sm leading-relaxed text-white/70"><b>Raka</b> untuk operasional: mitra, rapat, tindak lanjut, dan konten media sosial.</p>
            <p className="mt-1 text-sm leading-relaxed text-white/70"><b>Lumi</b> untuk koordinasi seluruh tim: progres, risiko, laporan lintas divisi, dan delegasi ke agen lain.</p>
          </div>
        </div>
      </section>

      <section id="alur-ai" className="mb-5 scroll-mt-20">
        <h2 className="mb-2 text-base font-semibold text-white">Bagaimana AI bekerja</h2>
        <Card>
          <WorkflowSteps title="Alur dari instruksi sampai hasil" />
          <p className="mt-3 text-sm leading-relaxed text-white/60">
            AI tidak langsung mengubah data penting. Tindakan berisiko menunggu persetujuan manusia, dan setiap file hasil
            dibuka ulang untuk diperiksa sebelum diserahkan. Bila penyedia AI gratis tidak tersedia, pekerjaan menunggu —
            sistem tidak mengarang jawaban.
          </p>
          <div className="mt-4"><StatusLegend title="Arti status pekerjaan AI" /></div>
          <div className="mt-4"><StatusLegend title="Arti status konten media sosial" items={SOCIAL_STATUSES_HELP} compact /></div>
        </Card>
      </section>

      <section id="agen" className="mb-5 scroll-mt-20">
        <h2 className="mb-2 text-base font-semibold text-white">Kenali asisten AI</h2>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Object.values(AGENT_GUIDES).map((a) => (
            <Card key={a.id} title={<span className="flex items-center gap-2"><Bot size={14} /> {a.name} <span className="font-normal text-white/45">· {a.role}</span></span>}>
              <p className="text-sm leading-relaxed text-white/70">{a.short}</p>
              <p className="mt-1 text-xs text-white/45">Mendampingi: {a.supports}</p>
              <div className="mt-2 text-xs font-medium text-white/70">Contoh instruksi</div>
              <ul className="mt-1 space-y-1 text-xs text-white/60">
                {a.prompts.map((p) => <li key={p} className="rounded bg-white/[0.04] p-1.5">“{p}”</li>)}
              </ul>
              <div className="mt-2 text-[11px] leading-relaxed text-amber-200/70">Tidak bisa: {a.cannotDo.join('; ')}.</div>
              <Link href={`/agents/${a.id}`} className="mt-2 inline-block text-xs text-sky-300 hover:underline">Buka profil {a.name} →</Link>
            </Card>
          ))}
        </div>
      </section>

      <section id="mulai-cepat" className="mb-5 scroll-mt-20">
        <h2 className="mb-2 text-base font-semibold text-white">Mulai cepat</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {QUICK_START.map((q) => (
            <Link key={q.href} href={q.href} className="card hover:border-brand-400/40">
              <div className="text-sm font-medium text-white">{q.label} <ArrowRight size={12} className="ml-1 inline text-white/30" /></div>
              <div className="mt-1 text-xs text-white/45">{q.hint}</div>
            </Link>
          ))}
        </div>
      </section>

      {GUIDE_GROUPS.map((g) => (
        <section key={g.id} id={`grup-${g.id}`} className="mb-6 scroll-mt-20">
          <h2 className="mb-2 text-base font-semibold text-white">{g.label}</h2>
          <div className="space-y-3">
            {Object.values(MODULES).filter((m) => m.group === g.id).map((m) => (
              <article key={m.key} id={m.key} className="card scroll-mt-20">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-white">{m.title}</h3>
                  <Link href={m.href} className="ml-auto text-xs text-sky-300 hover:underline">Buka halaman →</Link>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-white/75">{m.what}</p>
                <p className="mt-1 text-xs leading-relaxed text-white/55"><span className="font-medium text-white/70">Kapan dipakai:</span> {m.when}</p>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <div>
                    <div className="label">Cara menggunakan</div>
                    <ol className="list-decimal space-y-1 pl-5 text-sm text-white/70">{m.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                  </div>
                  <div className="space-y-2 text-sm">
                    <div><div className="label">Contoh</div><p className="text-white/70">“{m.example}”</p></div>
                    <div><div className="label">Hasil</div><p className="text-white/70">{m.result}</p></div>
                  </div>
                </div>
                {m.note && <p className="mt-2 rounded-lg bg-amber-500/10 p-2 text-xs leading-relaxed text-amber-200/90">Catatan: {m.note}</p>}
              </article>
            ))}
          </div>
        </section>
      ))}

      <section id="faq" className="mb-5 scroll-mt-20">
        <h2 className="mb-2 flex items-center gap-2 text-base font-semibold text-white"><HelpCircle size={16} /> Pertanyaan yang sering diajukan</h2>
        <Card>
          <div className="divide-y divide-white/5">
            {FAQ.map((f) => (
              <details key={f.q} className="group py-2">
                <summary className="cursor-pointer list-none text-sm font-medium text-white/85">{f.q}</summary>
                <p className="mt-1.5 text-sm leading-relaxed text-white/65">{f.a}</p>
              </details>
            ))}
          </div>
        </Card>
      </section>

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-center">
        <p className="text-sm text-white/70">Masih bingung mulai dari mana? Buka Dashboard dan pilih salah satu tombol di “Mulai pekerjaan”.</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <Link href="/dashboard" className="btn text-xs"><Sparkles size={14} /> Buka Dashboard</Link>
          <Link href="/agents" className="btn-ghost text-xs"><Bot size={14} /> Tanya AI</Link>
          <OnboardingReplay />
        </div>
      </div>
    </div>
  );
}

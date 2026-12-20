'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, BookOpen, Check, ChevronLeft, ChevronRight, FileText, LayoutDashboard, ListChecks, Megaphone, MessageSquare, ShieldCheck, Sparkles, Users, X } from 'lucide-react';

type Step = {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  title: string;
  body: React.ReactNode;
  href?: string;
  linkLabel?: string;
};

const STEPS: Step[] = [
  {
    icon: Sparkles, title: 'Selamat datang di Virtual Office',
    body: <><p>PKM-PI Virtual Office adalah ruang kerja digital tim untuk mengelola kegiatan PKM-PI: berkolaborasi, memakai AI, membuat dokumen, memantau pekerjaan, dan mengelola publikasi.</p>
      <p className="mt-2">Kamu tidak perlu menghafal istilah teknis. Setiap halaman menjelaskan fungsinya di bagian atas.</p></>,
  },
  {
    icon: LayoutDashboard, title: 'Kenali Dashboard', href: '/dashboard', linkLabel: 'Buka Dashboard',
    body: <><p>Dashboard adalah titik mulai. Di sana kamu melihat:</p>
      <ul className="mt-1 list-disc pl-5"><li>pekerjaanmu dan tenggat terdekat,</li><li>pekerjaan AI yang sedang berjalan,</li><li>hasil terbaru,</li><li>persetujuan yang menunggu keputusanmu.</li></ul></>,
  },
  {
    icon: Users, title: 'Kenali Raka dan Lumi', href: '/agents', linkLabel: 'Lihat semua agen',
    body: <><p><b>Raka</b> membantu pekerjaan operasional: mitra, rapat, tindak lanjut, dan konten media sosial.</p>
      <p className="mt-1"><b>Lumi</b> mengoordinasikan seluruh divisi: progres, risiko, laporan, dan pembagian tugas ke agen lain.</p>
      <p className="mt-2 text-white/55">Ada juga Nara (produk), Sena (keuangan), dan Bima (teknis).</p></>,
  },
  {
    icon: MessageSquare, title: 'Cara memberi instruksi kepada AI',
    body: <><p>Gunakan pola sederhana: <b>hasil apa + untuk siapa + dari data mana + batas waktu</b>.</p>
      <div className="mt-2 rounded-lg bg-black/25 p-2 text-white/75">“Raka, buat caption Instagram tentang kunjungan mitra minggu ini, dari catatan rapat, maksimal 3 paragraf.”</div>
      <p className="mt-2">Hindari instruksi kabur seperti “buatkan konten”. Sebutkan hasil yang kamu harapkan.</p></>,
  },
  {
    icon: FileText, title: 'Membuat dokumen, gambar, dan video', href: '/documents', linkLabel: 'Buka Dokumen',
    body: <><p><b>Dokumen:</b> buka menu Dokumen, tulis kebutuhan laporan/notulen, lalu AI menyiapkan file Word/PDF.</p>
      <p className="mt-1"><b>Gambar dan video:</b> buka Media Sosial, jalankan workflow konten Instagram. Hasilnya berupa gambar dan Reel yang bisa dipratinjau.</p>
      <p className="mt-2 text-white/55">Jika proses gagal, sistem menampilkan error — bukan hasil palsu.</p></>,
  },
  {
    icon: ListChecks, title: 'Mengelola tugas', href: '/tasks', linkLabel: 'Buka Tugas',
    body: <><p>Buat tugas dengan judul, penanggung jawab, prioritas, dan tenggat. Buka tugas untuk mengubah status atau mencatat hambatan.</p>
      <p className="mt-1">Gunakan filter “Tugas saya” untuk melihat pekerjaanmu saja.</p></>,
  },
  {
    icon: Megaphone, title: 'Membuat konten Instagram', href: '/social', linkLabel: 'Buka Media Sosial',
    body: <><p>Alurnya: <b>ide → caption → media → pratinjau → draft → review → approval → publikasi</b>.</p>
      <p className="mt-1">Tidak ada konten yang terbit tanpa persetujuan manusia. Periksa gambar/video dan caption sebelum meminta approval.</p></>,
  },
  {
    icon: ShieldCheck, title: 'Melakukan approval', href: '/approvals', linkLabel: 'Buka Persetujuan',
    body: <><p>AI tidak boleh mengubah keuangan, mengirim pesan ke luar, atau memublikasikan konten sendiri. Permintaan seperti itu muncul di halaman Persetujuan.</p>
      <p className="mt-1">Baca ringkasannya, cocokkan dengan data, lalu pilih <b>Setujui</b> atau <b>Tolak</b>.</p>
      <p className="mt-2 text-white/55">Onboarding ini hanya muncul sekali. Kamu bisa membukanya lagi dari halaman Panduan.</p></>,
  },
];

export function Onboarding({ memberId, memberName }: { memberId: string; memberName: string }) {
  const key = `pkm-onboarding-v1:${memberId}`;
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    setMounted(true);
    let seen: string | null = null;
    try { seen = localStorage.getItem(key); } catch { return; }
    if (!seen) setOpen(true);
  }, [key]);

  useEffect(() => {
    const start = () => { setStep(0); setOpen(true); };
    window.addEventListener('pkm:start-onboarding', start);
    return () => window.removeEventListener('pkm:start-onboarding', start);
  }, []);

  const close = useCallback(() => {
    try { localStorage.setItem(key, new Date().toISOString()); } catch { /* private mode: do not force it again this session */ }
    setOpen(false);
  }, [key]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [open, close]);

  if (!mounted || !open) return null;
  const s = STEPS[step];
  const Icon = s.icon;
  const last = step === STEPS.length - 1;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-white/10 bg-ink-800 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-500/20 text-brand-300"><Icon size={18} /></span>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] uppercase tracking-widest text-white/35">Panduan awal · {step + 1} dari {STEPS.length}</div>
            <h2 id="onboarding-title" className="truncate text-sm font-semibold text-white">{s.title}</h2>
          </div>
          <button onClick={close} className="rounded-lg p-2 text-white/50 hover:bg-white/5 hover:text-white" aria-label="Tutup panduan"><X size={18} /></button>
        </div>
        <div className="h-1 w-full bg-white/5"><div className="h-full bg-brand-500 transition-all" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 text-sm leading-relaxed text-white/75">
          {step === 0 && <p className="mb-2 text-white/60">Halo {memberName.split(' ')[0]} 👋</p>}
          {s.body}
          {s.href && <Link href={s.href} onClick={close} className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-sky-300 hover:underline">{s.linkLabel ?? 'Buka halaman'} <ArrowRight size={12} /></Link>}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 px-4 py-3">
          <button onClick={close} className="mr-auto text-xs text-white/45 hover:text-white/80">Lewati</button>
          <button onClick={() => setStep((v) => Math.max(0, v - 1))} disabled={step === 0} className="btn-ghost px-2 py-1.5 text-xs disabled:opacity-30"><ChevronLeft size={14} /> Kembali</button>
          {last
            ? <button onClick={close} className="btn px-3 py-1.5 text-xs"><Check size={14} /> Selesai</button>
            : <button onClick={() => setStep((v) => Math.min(STEPS.length - 1, v + 1))} className="btn px-3 py-1.5 text-xs">Lanjut <ChevronRight size={14} /></button>}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-white/5 px-4 py-2 text-[11px] text-white/35">
          <span className="inline-flex items-center gap-1"><BookOpen size={11} /> Panduan lengkap tersedia kapan saja di menu Panduan.</span>
        </div>
      </div>
    </div>
  );
}

import Link from 'next/link';
import { Terminal } from '@/components/Terminal';
import { PageHeader } from '@/components/ui';

export default function CommandPage() {
  return (
    <div className="flex h-[calc(100vh-150px)] flex-col p-4 md:h-[calc(100vh-40px)] md:p-6">
      <PageHeader
        title="Terminal Perintah"
        subtitle="Ketik perintah untuk menjalankan operasi nyata, sama seperti lewat menu. Contoh: /help, /intel risks, /evidence coverage, /agent ask product &quot;…&quot;."
        actions={<Link href="/guide#command" className="btn-ghost text-xs">Panduan Terminal</Link>}
      />
      <div className="mb-3 rounded-xl border border-white/10 bg-black/10 px-3 py-2 text-xs leading-relaxed text-white/55">
        <b className="text-white/75">Kapan dipakai:</b> bila kamu nyaman mengetik perintah dan ingin bekerja lebih cepat. Ketik <code className="text-sky-300">/help</code> untuk daftar perintah, lalu tekan Enter. Hasilnya nyata dan tercatat di Riwayat Aktivitas.
      </div>
      <Terminal className="min-h-0 flex-1" />
    </div>
  );
}

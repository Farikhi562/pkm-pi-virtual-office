/**
 * Turns raw technical error strings into plain-language Indonesian messages.
 * The raw error is never deleted — callers may show it inside a collapsed "detail teknis" block.
 */
import { EXECUTION_STATUSES, type StatusHelp } from './content';

export function statusHelpOf(status: string): StatusHelp | undefined {
  return EXECUTION_STATUSES.find((s) => s.key === status);
}

export function statusLabel(status: string): string {
  return statusHelpOf(status)?.label ?? status.replace(/_/g, ' ');
}

export function humanizeError(raw?: string | null): string | null {
  if (!raw) return null;
  const m = raw.toLowerCase();
  if (/no (free )?provider|all providers|provider unavailable|no provider|provider.*not ready|not ready|semua penyedia|waiting_provider/.test(m)) {
    return 'Semua penyedia AI gratis sedang tidak tersedia. Pekerjaan disimpan dan akan dicoba lagi; kamu bisa memeriksa menu Pengaturan AI.';
  }
  if (/rate.?limit|too many requests|429|quota|throttl/.test(m)) {
    return 'Penyedia AI membatasi jumlah permintaan untuk sementara. Tunggu sebentar lalu jalankan ulang.';
  }
  if (/ffmpeg|binary is not available|video/.test(m)) {
    return 'Pembuatan video gagal di server (ffmpeg). File video tidak dibuat dan tidak ada video palsu yang ditampilkan. Buka detail teknis atau hubungi ketua tim.';
  }
  if (/cloudflare|workers ai|image generation|imagegen/.test(m)) {
    return 'Pembuatan gambar AI gagal. Tidak ada gambar pengganti yang ditampilkan. Kamu bisa mencoba lagi atau memakai template bawaan.';
  }
  if (/timed? ?out|etimedout|timeout|did not finish within|aborted/.test(m)) {
    return 'Proses memakan waktu terlalu lama lalu dihentikan. Coba lagi; bila data besar, pecah menjadi bagian yang lebih kecil.';
  }
  if (/invalid json|wrong shape|did not return json|parse/.test(m)) {
    return 'AI mengembalikan jawaban yang tidak bisa dibaca sebagai konten yang valid. Coba jalankan ulang.';
  }
  if (/too little content|unsupported facts|did not return/.test(m)) {
    return 'Data sumber terlalu sedikit untuk menyusun konten yang didukung data. Tambahkan catatan proyek lalu jalankan ulang.';
  }
  if (/verif|not verified|corrupt|checksum|sha/.test(m)) {
    return 'File hasil tidak lolos pemeriksaan. File yang tidak lolos tidak ditampilkan sebagai hasil jadi.';
  }
  if (/approval/.test(m)) {
    return 'Tindakan ini menunggu persetujuan manusia di halaman Persetujuan.';
  }
  if (/not allowed|forbidden|permission|unauthori[sz]ed|cannot assign|only the|leader only|your role/.test(m)) {
    return 'Kamu tidak memiliki izin untuk tindakan ini. Hubungi ketua tim bila membutuhkan akses.';
  }
  if (/not found|does not exist|unknown (agent|workflow|file|tool)/.test(m)) {
    return 'Data yang diminta tidak ditemukan. Mungkin sudah dihapus atau tautannya sudah tidak berlaku.';
  }
  if (/needs? (a |an )?input|waiting for input|upload/.test(m)) {
    return 'AI membutuhkan informasi atau file tambahan untuk melanjutkan.';
  }
  return 'Terjadi kendala saat memproses pekerjaan ini. Buka detail teknis untuk melihat penyebabnya, lalu coba lagi atau minta bantuan ketua tim.';
}

/** Friendly label for agent presence in the office / agents page. */
export const AGENT_STATUS_LABELS: Record<string, string> = {
  IDLE: 'Siap membantu',
  WORKING: 'Sedang bekerja',
  RESEARCHING: 'Sedang meneliti',
  MEETING: 'Sedang rapat',
  WAITING_APPROVAL: 'Menunggu persetujuan',
  WAITING_PROVIDER: 'Menunggu penyedia AI',
  BLOCKED: 'Terhenti sementara',
  COMPLETED: 'Selesai',
};

export function agentStatusLabel(status: string): string {
  return AGENT_STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}

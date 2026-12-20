/**
 * Quick-intent detection for the Telegram/WhatsApp assistant.
 * Pure and conservative: it only matches short *questions* about things the app can answer instantly from real data
 * (progress, my tasks, pending approvals, agents, help). Anything that sounds like an instruction ("buatkan…", "tolong…")
 * is never matched here, so it still goes to an AI agent as a real job.
 */
export type QuickIntent = 'progress' | 'tasks' | 'approvals' | 'agents' | 'help' | null;

const ACTION_START = /^\s*(tolong|buat(kan|in)?|bikin(in)?|cari(kan|in)?|analisis|analisa|ringkas(kan)?|rangkum|siapkan|susun(kan)?|hitung(kan)?|bandingkan|kirim(kan)?|tuliskan|tulis(in)?|generate|create|make|please|coba|catat|tambah(kan)?|ubah|hapus)\b/i;
const QUESTION = /(\?|\b(apa|apakah|gimana|bagaimana|sampai mana|sejauh mana|siapa|berapa|mana|ada)\b)/i;

export function detectIntent(raw: string): QuickIntent {
  const t = raw.trim().toLowerCase().replace(/^(bot|hai|halo|hi|hey)[,!\s]+/i, '');
  if (!t || t.startsWith('/') || t.length > 140) return null;
  if (ACTION_START.test(t)) return null;

  if (/^(help|bantuan|menu|tolong bantu|bisa apa|kamu bisa apa|lu bisa apa|cara (pakai|pake|menggunakan)|gimana (cara )?(pakai|pake|menggunakan))\b/.test(t)) return 'help';
  if (/\b(agen|agent)\b/.test(t) && QUESTION.test(t)) return 'agents';
  if (/\b(approval|persetujuan|disetujui|menunggu (di)?setuju)\b/.test(t) && QUESTION.test(t)) return 'approvals';
  if (/\b(tugas|task|kerjaan)(ku|nya)?\b/.test(t) && /\b(saya|aku|gua|gue|ku|punyaku|milikku)\b|tugasku/.test(t) && QUESTION.test(t)) return 'tasks';
  if (/\b(perkembangan|progres|progress|kemajuan|status proyek|update)\b/.test(t) && QUESTION.test(t)) return 'progress';
  return null;
}

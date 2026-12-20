/**
 * Deterministic intent detection and conservative fact extraction for project updates sent by team members
 * through Telegram / WhatsApp / quick capture.
 *
 * Why deterministic: small/free LLMs frequently classify informal Indonesian ("mitraku udh ketemu warung
 * cirebonan") as chat or drop the record. These rules only recognise clear, factual project information and
 * never invent unknown values: owner, address, official partner name, dates and cooperation status stay null
 * unless the message itself states them. The original message is always kept separately in captures.text.
 */

export type ProjectUpdateCategory =
  | 'perkembangan_mitra'
  | 'informasi_mitra'
  | 'keputusan_proyek'
  | 'update_tugas'
  | 'kegiatan_proyek'
  | 'proposal';

export const PROJECT_UPDATE_CATEGORY_LABELS: Record<ProjectUpdateCategory, string> = {
  perkembangan_mitra: 'Perkembangan mitra',
  informasi_mitra: 'Informasi mitra',
  keputusan_proyek: 'Keputusan proyek',
  update_tugas: 'Update tugas',
  kegiatan_proyek: 'Kegiatan proyek',
  proposal: 'Proposal',
};

export interface ProjectUpdateExtraction {
  type: 'project_update';
  category: ProjectUpdateCategory;
  categoryLabel: string;
  /** Clear facts stated in the message (never fills unknowns). */
  facts: string;
  /** Official/legal partner name — only known if the message explicitly says it; normally null. */
  officialPartnerName: string | null;
  /** Business/place/person mentioned in the message, without claiming it is the official partner name. */
  mentionedName: string | null;
  ownerName: string | null;
  location: string | null;
  cooperationStatus: string | null;
  /** Explicit date phrase from the message (e.g. "besok", "kemarin", "hari Jumat"); null when not stated. */
  dateText: string | null;
  /** Extra structured hints; every field not clearly stated stays null. */
  personName: string | null;
  taskObject: string | null;
  status: string | null;
  decision: string | null;
  activity: string | null;
}

export type ProjectUpdateDetection =
  | { kind: 'project_update'; extraction: ProjectUpdateExtraction }
  | { kind: 'ambiguous'; reply: string }
  | { kind: 'chat'; reply: string };

export const CAPTURE_SUCCESS_PREFIX = 'Siap, informasi';
export const CAPTURE_FAILURE_REPLY = 'Informasinya belum berhasil dicatat. Silakan coba kembali.';
export const AMBIGUOUS_REPLY =
  'Maksudnya perkembangan apa ya? Contoh: "mitraku sudah ketemu Warung Cirebonan" atau "proposal bab 1 sudah selesai". Belum ada yang aku catat.';
export const CASUAL_CHAT_REPLY =
  'Halo! Kalau ada info perkembangan proyek (mitra, kegiatan, proposal, keputusan, atau tugas), tulis saja di sini supaya aku catat ke database proyek.';

const SLANG_WORDS: Record<string, string> = {
  udh: 'sudah', udah: 'sudah', uda: 'sudah', dah: 'sudah', dh: 'sudah',
  blm: 'belum', belom: 'belum', blom: 'belum',
  msh: 'masih', masi: 'masih',
  bsk: 'besok', bsok: 'besok',
  kmrn: 'kemarin', kemaren: 'kemarin',
  tdi: 'tadi',
  gk: 'tidak', ga: 'tidak', gak: 'tidak', ngga: 'tidak', nggak: 'tidak', engga: 'tidak', enggak: 'tidak', kagak: 'tidak', tdk: 'tidak', tak: 'tidak',
  mo: 'mau', mw: 'mau',
  dgn: 'dengan', dg: 'dengan', sm: 'dengan', yg: 'yang',
  dpt: 'dapat', dapet: 'dapat',
  jd: 'jadi', jdi: 'jadi',
  skrg: 'sekarang', skrng: 'sekarang',
  jg: 'juga', jga: 'juga',
  dr: 'dari', utk: 'untuk', org: 'orang',
  ketemu: 'menemukan', nemu: 'menemukan', nemuin: 'menemukan',
  nyelesaiin: 'menyelesaikan', selesaiin: 'menyelesaikan', nyelesain: 'menyelesaikan', selesain: 'menyelesaikan',
  ngerjain: 'mengerjakan',
  bikin: 'membuat', bikinin: 'membuat',
  wawancarain: 'wawancara', interview: 'wawancara',
  survey: 'survei',
  meet: 'rapat', meeting: 'rapat',
  doc: 'dokumen', dok: 'dokumen',
};

function normaliseWords(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}\s:-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => {
      const mapped = SLANG_WORDS[w];
      if (mapped) return mapped;
      // Common elongated informal spellings: udahh, bgt, banget, dll.
      if (/^(udah+|udh+|uda+h*)$/.test(w)) return 'sudah';
      if (/^(blm+|belom+|blom+)$/.test(w)) return 'belum';
      if (/^(bsk+|bsok+)$/.test(w)) return 'besok';
      if (/^(kmrn+|kemaren+|kemarin+)$/.test(w)) return 'kemarin';
      if (/^(msh+|masi+h*)$/.test(w)) return 'masih';
      if (/^(gk+|gak+|ngga+k*|nggak+|engga+k*|kagak+)$/.test(w)) return 'tidak';
      if (/^(mo+|mw+)$/.test(w)) return 'mau';
      if (/^(dgn+|dg+)$/.test(w)) return 'dengan';
      if (/^(dpt+|dapet+)$/.test(w)) return 'dapat';
      if (/^(nemu+|nemuin+|ketemu+)$/.test(w)) return 'menemukan';
      return w;
    })
    .join(' ');
}

const CASUAL_CHAT_RE = /^(?:halo+|hai+|hi+|hello+|pagi|siang|sore|malam|assalamualaikum|assalamu alaikum|permisi|selamat (?:pagi|siang|sore|malam)|apa kabar|apa kabarnya|gimana kabar|gimana kabarnya|kabar baik|makasih(?: ya| banyak)?|terima kasih(?: ya| banyak)?|thanks(?: a lot)?|thank you|thx|ok(?:e|ay|ey)?|oke+|siap|baik|mantap|keren|sip|wkwk+|hehe+|haha+|bisa bantu(?: gue| aku| saya)?(?: gak| nggak)?)(?:[\s,!.]*(?:halo+|hai+|kak|min|bot|ya|dong|deh|nih|kok|sih|apa kabar))*[\s!,.?]*$/i;

export function isCasualChat(raw: string): boolean {
  const t = raw.trim();
  if (!t || t.startsWith('/') || t.length > 120) return false;
  if (/\b(mitra|proposal|tugas|proyek|project|kegiatan|rapat|wawancara|survei|observasi|dosen|dokumen|desain|laporan|panel|data)\b/i.test(t)) return false;
  return CASUAL_CHAT_RE.test(t);
}

export function casualChatReply(raw: string): string {
  if (/\b(makasih|terima kasih|thanks|thank you|thx)\b/i.test(raw)) return 'Sama-sama! Kalau ada info perkembangan proyek, tulis saja di sini ya.';
  return CASUAL_CHAT_REPLY;
}

const IMPERATIVE_START = /^(?:tolong|buat(?:kan|in)?|bikin(?:in)?|cari(?:kan|in)?|analisis|analisa|ringkas(?:kan)?|rangkum|siapkan|susun(?:kan)?|cek(?:kan)?|hitung(?:kan)?|bandingkan|jelaskan|kirim(?:kan)?|tuliskan|tulis(?:in)?|generate|create|make|please|coba|catat|tambah(?:kan)?|ubah|hapus)\b/i;
const MONEY_RE = /\b(?:rp\s*\d|\d[\d.,]*\s*(?:rb|ribu|jt|juta|k)\b)/i;
const MONEY_VERB_RE = /\b(?:beli|bayar|belanja|ongkos|harga|biaya|pengeluaran|keluar|transaksi|tagihan)\b/i;

const BUSINESS_TYPE = '(?:warung|toko|umkm|kedai|kafe|cafe|resto|rumah\\s+makan|rm|apotek|bengkel|salon|laundry|kios|pedagang|supplier|vendor)';
const STOP_NAME_WORDS = new Set([
  'setuju', 'bersedia', 'mau', 'sudah', 'belum', 'yang', 'di', 'ke', 'dari', 'untuk', 'buat', 'dan', 'dengan', 'sama', 'jadi', 'menjadi', 'sebagai', 'baru', 'calon', 'akan', 'bisa', 'kerja', 'bekerja', 'sama', 'tertarik', 'menolak', 'ditemui', 'menemukan', 'ketemu', 'dihubungi', 'menerima', 'adalah', 'itu', 'ini', 'nya', 'punya', 'milik', 'dekat', 'samping', 'depan', 'belakang', 'pinggir', 'jalan', 'jl', 'miliknya', 'tersebut', 'juga', 'lagi', 'masih', 'telah', 'merasa', 'ingin', 'pengen', 'pingin', 'minta', 'meminta', 'sedang', 'masuk', 'buka', 'tutup', 'ramai', 'bagus', 'enak', 'deh', 'nih', 'ya', 'ok', 'oke', 'okay', 'okey', 'sip', 'siap', 'banget', 'bgt', 'terus', 'lalu', 'kemudian', 'tapi', 'sangat', 'lg',
]);

function titleCaseWords(s: string): string {
  return s.split(/\s+/).map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ');
}

/** Extract an explicitly mentioned business name after a business type word, without making anything up. */
export function extractMentionedBusinessName(raw: string): string | null {
  const re = new RegExp(`\\b(${BUSINESS_TYPE})\\s+([\\p{L}][\\p{L}'-]*(?:\\s+[\\p{L}][\\p{L}'-]*){0,3})`, 'iu');
  const m = re.exec(raw);
  if (!m) return null;
  const nameWords: string[] = [];
  for (const w of m[2].split(/\s+/)) {
    const low = w.toLowerCase();
    if (STOP_NAME_WORDS.has(low)) break;
    if (/^(warung|toko|umkm|kedai|kafe|cafe|resto|rumah|makan|apotek|bengkel|salon|laundry|kios|pedagang)$/.test(low)) break;
    nameWords.push(w);
    if (nameWords.length >= 4) break;
  }
  if (!nameWords.length) return null;
  // Do not treat a lone adjective/verb as a name; require at least 2 letters and not a known stopword.
  return titleCaseWords([m[1], ...nameWords].join(' '));
}

function cleanFactSentence(raw: string): string {
  let s = raw.trim().replace(/\s+/g, ' ').replace(/[.?!]+$/g, '');
  const replacements: [RegExp, string][] = [
    [/\b(udh|udah|uda|dah|dh)\b/gi, 'sudah'],
    [/\b(blm|belom|blom)\b/gi, 'belum'],
    [/\b(msh|masi)\b/gi, 'masih'],
    [/\b(bsk|bsok)\b/gi, 'besok'],
    [/\b(kmrn|kemaren)\b/gi, 'kemarin'],
    [/\b(gk|gak|ngga|nggak|engga|enggak|kagak|tdk)\b/gi, 'tidak'],
    [/\b(mo|mw)\b/gi, 'mau'],
    [/\b(dgn|dg)\b/gi, 'dengan'],
    [/\b(dpt|dapet)\b/gi, 'dapat'],
    [/\b(nemu|nemuin|ketemu)\b/gi, 'menemukan'],
    [/\b(nyelesaiin|selesaiin|nyelesain|selesain)\b/gi, 'menyelesaikan'],
    [/\b(interview)\b/gi, 'wawancara'],
    [/\b(survey)\b/gi, 'survei'],
    [/\b(meet|meeting)\b/gi, 'rapat'],
  ];
  for (const [re, to] of replacements) {
    s = s.replace(re, (m) => (/^[A-Z]/.test(m) ? to[0].toUpperCase() + to.slice(1) : to));
  }
  s = s.replace(/^./, (c) => c.toUpperCase());
  return s ? `${s}.` : '';
}

function detectDateText(raw: string): string | null {
  const t = raw.toLowerCase();
  const patterns: [RegExp, string][] = [
    [/\b(hari ini|hr ini|skrg|sekarang)\b/i, 'hari ini'],
    [/\b(kemarin|kmrn|kemaren)\b/i, 'kemarin'],
    [/\b(besok|bsk|bsok)\b/i, 'besok'],
    [/\b(nanti)\b/i, 'nanti'],
    [/\b(hari\s+(?:senin|selasa|rabu|kamis|jumat|jum\'at|sabtu|minggu))\b/i, ''],
    [/\b(minggu ini|minggu depan|bulan ini|bulan depan)\b/i, ''],
  ];
  for (const [re, label] of patterns) {
    const m = re.exec(t);
    if (m) return label || titleCaseWords(m[1]);
  }
  return null;
}

function extraStatus(raw: string): { status: string | null; activity: string | null; taskObject: string | null } {
  const t = raw.trim().replace(/[.?!]+$/g, '').replace(/\s+/g, ' ');
  const waiting = /\b(?:masih\s+)?menunggu\s+(.+)$/i.exec(t);
  if (waiting) {
    const subject = t.slice(0, waiting.index).replace(/\bmasih\s*$/i, '').trim();
    return { status: `menunggu ${waiting[1].trim()}`, activity: null, taskObject: titleCaseWords(subject) };
  }
  if (/\bmasih\s+(?:proses|dikerjakan|diproses|berjalan)\b/i.test(t)) return { status: 'masih diproses', activity: null, taskObject: null };
  if (/\bsudah\s+(?:dikirim|terkirim|dikirimkan)\b/i.test(t) || /\b(?:sudah|telah)\s+terkirim\b/i.test(t)) return { status: 'terkirim', activity: null, taskObject: null };
  if (/\b(?:sudah|telah)\s+(?:selesai|beres|kelar)\b/i.test(t)) return { status: 'selesai', activity: null, taskObject: null };
  if (/\b(?:sudah|telah)\s+menyelesaikan\b/i.test(t)) return { status: 'selesai', activity: null, taskObject: null };
  if (/\b(?:mau|akan|berencana|rencana)\b/i.test(t) || /\bbesok\b/i.test(t)) return { status: 'direncanakan', activity: null, taskObject: null };
  return { status: null, activity: null, taskObject: null };
}

function makeExtraction(category: ProjectUpdateCategory, input: Partial<ProjectUpdateExtraction> & { facts: string }): ProjectUpdateExtraction {
  return {
    type: 'project_update',
    category,
    categoryLabel: PROJECT_UPDATE_CATEGORY_LABELS[category],
    facts: input.facts,
    officialPartnerName: input.officialPartnerName ?? null,
    mentionedName: input.mentionedName ?? null,
    ownerName: input.ownerName ?? null,
    location: input.location ?? null,
    cooperationStatus: input.cooperationStatus ?? null,
    dateText: input.dateText ?? null,
    personName: input.personName ?? null,
    taskObject: input.taskObject ?? null,
    status: input.status ?? null,
    decision: input.decision ?? null,
    activity: input.activity ?? null,
  };
}

/**
 * Detect whether a chat message is a clear project update, an ambiguous project-related message (needs a short
 * clarification), casual chat, or something else (null — leave for LLM/request routing).
 */
export function detectProjectUpdate(raw: string): ProjectUpdateDetection | null {
  const original = raw.trim();
  if (!original || original.startsWith('/') || original.length > 2000) return null;
  if (isCasualChat(original)) return { kind: 'chat', reply: casualChatReply(original) };
  if (IMPERATIVE_START.test(original)) return null;
  // Questions are requests for information/help, not factual updates.
  const rawQuestion = /\?\s*$/.test(original) || /^(?:apa|apakah|gimana|bagaimana|kapan|siapa|berapa|mana|kenapa|mengapa)\b/i.test(original);
  if (rawQuestion) return null;
  if (MONEY_RE.test(original) && MONEY_VERB_RE.test(original)) return null;

  const low = normaliseWords(original);
  const dateText = detectDateText(original);
  const mentionedName = extractMentionedBusinessName(original);
  const hasPartner = /\b(mitra|mitraku|mitranya|partner|warung|toko|umkm|kedai|kafe|cafe|resto|rumah makan|pemilik|pedagang|supplier|vendor)\b/.test(low);
  const hasProposal = /\b(proposal|bab \d+|bab [ivx]+|laporan|draft|skripsi|artikel|luaran|abstrak|metodologi|pendahuluan|landasan teori|tinjauan pustaka)\b/.test(low);
  const hasActivity = /\b(kegiatan|aktivitas|aktifitas|survei|wawancara|observasi|rapat|kunjungan|kunjung|sosialisasi|penyuluhan|pelatihan|uji|pengujian|praktek|praktik|lapangan|monev|monitoring|evaluasi|presentasi|seminar|sidang|bimbingan|konsultasi|dosen|pembina)\b/.test(low);
  const hasTask = /\b(tugas|task|pekerjaan|kerjaan|dokumen|file|berkas|desain|rancangan|prototipe|produk|alat|panel|sistem|aplikasi|website|data|bahan|surat|formulir|logbook|notulen|jadwal|materi|anggaran|rab|survei|wawancara|observasi|rapat|kunjungan|uji|pengujian|revisi)\b/.test(low);
  const hasProject = hasPartner || hasProposal || hasActivity || hasTask;
  const doneMarker = /\b(sudah|telah|selesai|beres|kelar|berhasil|terlaksana|terkirim|dikirim|dapat|mendapatkan|menemukan|menyelesaikan|mengerjakan|membuat|mengirim|mengumpulkan|memperbaiki|mendapat|jalan|jadi)\b/.test(low);
  const waitingMarker = /\b(masih|menunggu|nunggu|pending|belum|proses|sedang)\b/.test(low);
  const planMarker = /\b(besok|nanti|akan|mau|ingin|rencana|berencana)\b/.test(low);

  // ---- New partner / partner progress (informal, no LLM needed) ----
  const partnerAgreement = hasPartner && /\b(setuju|sepakat|kerja sama|bekerja sama|kolaborasi|deal|bersedia|jadi mitra|menjadi mitra|bergabung)\b/.test(low);
  const partnerFound = hasPartner && /\b(menemukan|menemui|bertemu|ditemukan|dapat|mendapatkan)\b/.test(low) && /(?:^|\s)(mitra|mitraku|mitranya|partner|warung|toko|umkm|kedai|kafe|cafe|resto|rumah makan|pemilik|pedagang|supplier|vendor)(?:\s|$)/.test(low);
  const newPartnerInfo = hasPartner && (/\b(calon mitra|mitra baru)\b/.test(low) || (/\bpemilik\b/.test(low) && /\b(warung|toko|usaha|umkm|tempat)\b/.test(low) && /\b(bersedia|mau|setuju|tertarik)\b/.test(low)));
  const partnerDecidesSchedule = hasPartner && /\b(memilih|pilih)\b/.test(low) && /\b(jadwal|pertemuan|rapat|wawancara|kunjungan|hari)\b/.test(low);

  if (newPartnerInfo) {
    const cooperation = partnerAgreement
      ? (/\bbersedia\b/.test(low) ? 'bersedia menjadi mitra' : /\bsetuju\b/.test(low) ? 'setuju' : 'tertarik menjadi mitra')
      : null;
    return {
      kind: 'project_update',
      extraction: makeExtraction('informasi_mitra', {
        facts: cleanFactSentence(original),
        mentionedName,
        cooperationStatus: cooperation,
        dateText,
      }),
    };
  }

  if (partnerAgreement && !partnerDecidesSchedule) {
    const cooperation = /\b(kerja sama|bekerja sama|kolaborasi|deal)\b/.test(low)
      ? (/\bsetuju\b/.test(low) ? 'setuju bekerja sama' : /\bsepakat\b/.test(low) ? 'sepakat bekerja sama' : /\bdeal\b/.test(low) ? 'deal' : null)
      : /\bbersedia\b/.test(low) ? 'bersedia menjadi mitra' : /\bjadi mitra\b|\bmenjadi mitra\b|\bbergabung\b/.test(low) ? 'bersedia menjadi mitra' : null;
    const isFinding = /\b(menemukan|menemui|bertemu|ditemukan)\b/.test(low);
    const category: ProjectUpdateCategory = isFinding && mentionedName ? 'informasi_mitra' : 'perkembangan_mitra';
    let facts = cleanFactSentence(original);
    if (mentionedName && /\b(menemukan|menemui|bertemu|ditemukan)\b/.test(low)) {
      facts = `Mitra telah menemukan ${mentionedName}.`;
    }
    return {
      kind: 'project_update',
      extraction: makeExtraction(category, {
        facts,
        mentionedName,
        cooperationStatus: cooperation,
        dateText,
      }),
    };
  }

  if (partnerFound && !partnerDecidesSchedule) {
    if (/\bmitra\b|\bmitraku\b|\bmitranya\b|\bpartner\b/.test(low)) {
      // "mitraku udh ketemu warung cirebonan" → partner progress; official partner name/location/date unknown.
      const facts = mentionedName ? `Mitra telah menemukan ${mentionedName}.` : cleanFactSentence(original);
      return {
        kind: 'project_update',
        extraction: makeExtraction('perkembangan_mitra', { facts, mentionedName, dateText }),
      };
    }
    // "Kami menemukan warung Cirebonan." → new partner information.
    const facts = mentionedName ? `Tim menemukan ${mentionedName}.` : cleanFactSentence(original);
    return {
      kind: 'project_update',
      extraction: makeExtraction('informasi_mitra', { facts, mentionedName, dateText }),
    };
  }

  if (newPartnerInfo) {
    return {
      kind: 'project_update',
      extraction: makeExtraction('informasi_mitra', {
        facts: cleanFactSentence(original),
        mentionedName,
        cooperationStatus: /\b(bersedia|mau|setuju|tertarik)\b/.test(low) ? 'bersedia menjadi mitra' : null,
        dateText,
      }),
    };
  }

  // ---- Project decisions ----
  const decisionMarker = /\b(keputusan|diputuskan|memutuskan|disepakati|menyepakati|sepakat|kita jadi|kami jadi|tim jadi|jadi pakai|jadi pake|akan pakai|akan pake|memilih|dipilih|pilih)\b/.test(low);
  const strongDecision = /\b(keputusan|diputuskan|memutuskan|disepakati|menyepakati)\b/.test(low)
    || /\btim\s+(?:sepakat|setuju|memilih|memutuskan)\b/.test(low)
    || /\b(?:kita|kami)\s+jadi\b/.test(low)
    || (/\bmitra\b/.test(low) && /\b(?:memilih|pilih)\b/.test(low) && /\b(?:jadwal|pertemuan|rapat)\b/.test(low))
    || (/\b(?:sepakat|setuju)\b/.test(low) && /\b(?:pakai|pake|menggunakan|metode|panel|jadwal|rencana|anggaran)\b/.test(low));
  if (decisionMarker && strongDecision) {
    let decision: string | null = null;
    const pakai = /\b(?:jadi\s+)?(?:pakai|pake|menggunakan)\s+(.+)$/i.exec(original.replace(/[.?!]+$/g, ''));
    if (pakai) decision = titleCaseWords(pakai[1].replace(/\bini\b/gi, '').trim()).replace(/^Ini\b/, '').trim();
    if (/\bmitra\s+(?:memilih|pilih)\b/i.test(original)) decision = cleanFactSentence(original).replace(/\.$/, '');
    return {
      kind: 'project_update',
      extraction: makeExtraction('keputusan_proyek', {
        facts: cleanFactSentence(original),
        decision,
        dateText,
        mentionedName,
      }),
    };
  }

  // ---- Proposal updates ----
  const proposalProgress = hasProposal && (doneMarker || waitingMarker || /\b(final|finalisasi|disetujui|ditandatangani|direvisi|dikumpul|dikumpulkan|progres|progress|selesai|beres|kelar|masih|menunggu|belum)\b/.test(low));
  if (hasProposal && proposalProgress) {
    const ex = extraStatus(original);
    const subject = /\b(proposal[^,.;]*|bab\s+[ivx\d]+[^,.;]*)/i.exec(original)?.[0]?.trim() ?? null;
    return {
      kind: 'project_update',
      extraction: makeExtraction('proposal', {
        facts: cleanFactSentence(original),
        dateText,
        taskObject: ex.taskObject ?? (subject ? titleCaseWords(subject) : null),
        status: ex.status,
      }),
    };
  }

  // ---- Activity/project updates ----
  const activityDone = hasActivity && (doneMarker || waitingMarker || planMarker);
  const taskUpdate = hasTask && (
    /\b(?:sudah|telah)\s+(?:menyelesaikan|mengerjakan|membuat|mengirim|mengumpulkan|memperbaiki|selesai|dikirim|terkirim|dikumpulkan|diselesaikan|dikerjakan)\b/.test(low)
    || /\b(?:dokumen|file|berkas|laporan|tugas|proposal|surat|formulir|desain|rancangan|data|logbook|notulen|materi)\b.*\b(?:sudah|telah)\s+(?:dikirim|terkirim|diselesaikan|selesai|dikumpulkan|dikumpul|diperbaiki|dibuat)\b/.test(low)
    || /\b(?:masih\s+)?menunggu\s+(?:konfirmasi|persetujuan|balasan|jawaban|acc|approval|respons|respon)\b/.test(low)
  );
  const taskLike = taskUpdate && !partnerAgreement && !newPartnerInfo;

  if (taskLike && !(hasActivity && planMarker && !waitingMarker && !/\b(?:sudah|telah|selesai|beres|kelar|dikirim|terkirim|menyelesaikan|dikerjakan)\b/.test(low))) {
    const ex = extraStatus(original);
    // "Fawwaz sudah menyelesaikan desain." → personName Fawwaz, taskObject desain
    let personName: string | null = null;
    let obj = ex.taskObject;
    const personTask = /^([\p{L}][\p{L}'-]*)\s+(?:sudah|telah)\s+(?:menyelesaikan|mengerjakan|membuat|mengirim|mengumpulkan|memperbaiki)\s+(.+)$/iu.exec(original.replace(/[.?!]+$/g, '').trim());
    if (personTask && !STOP_NAME_WORDS.has(personTask[1].toLowerCase()) && !['dokumen', 'proposal', 'laporan', 'surat', 'file', 'berkas', 'data', 'tugas', 'desain'].includes(personTask[1].toLowerCase())) {
      personName = titleCaseWords(personTask[1]);
      obj = titleCaseWords(personTask[2].trim());
    }
    if (!obj) {
      const passive = /^(.+?)\s+(?:sudah|telah|masih|sedang)\b/iu.exec(original.replace(/[.?!]+$/g, '').trim());
      if (passive && /\b(dokumen|file|berkas|laporan|surat|formulir|desain|data|logbook|notulen|proposal|tugas|wawancara|survei|observasi|rapat)\b/i.test(passive[1])) obj = titleCaseWords(passive[1].trim());
    }
    return {
      kind: 'project_update',
      extraction: makeExtraction('update_tugas', {
        facts: cleanFactSentence(original),
        dateText,
        personName,
        taskObject: obj,
        status: ex.status ?? (/\b(?:dikirim|terkirim)\b/.test(low) ? 'terkirim' : /\b(?:selesai|beres|kelar|menyelesaikan)\b/.test(low) ? 'selesai' : null),
      }),
    };
  }

  if (hasActivity && activityDone) {
    const ex = extraStatus(original);
    // Avoid catching generic planned activities that are actually task updates already handled above.
    const status = ex.status ?? (/\b(?:mau|akan|berencana|rencana|besok|nanti)\b/.test(low) ? 'direncanakan' : /\b(?:sudah|telah)\b/.test(low) ? 'selesai' : null);
    let activity: string | null = null;
    const actMatch = /\b(?:mau|akan|sudah|telah|sedang|masih)?\s*(?:melakukan|ada|mengadakan|ikut|pergi)?\s*(survei|survey|wawancara|interview|observasi|rapat|meeting|kunjungan|sosialisasi|penyuluhan|pelatihan|uji|pengujian|praktek|praktik|bimbingan|konsultasi|presentasi|seminar|sidang)\b[^,.;]*/i.exec(original);
    if (actMatch) activity = cleanFactSentence(actMatch[0]).replace(/\.$/, '');
    return {
      kind: 'project_update',
      extraction: makeExtraction('kegiatan_proyek', {
        facts: cleanFactSentence(original),
        dateText,
        activity: activity ? titleCaseWords(activity) : null,
        status,
      }),
    };
  }

  // ---- Ambiguous project-related message: ask a short clarification, never record as a note ----
  const vagueCue = /\b(ada info|ada kabar|ada update|update nih|info nih|mau lapor|lapor|mau ngasih tau|mau kasih tau|mau bilang|mau cerita|ada sesuatu|ada yang baru|barusan|gitu deh|gitu aja|gitu|begitu|gak jelas|tidak jelas|bingung|gatau|gak tau|tidak tau|kurang tau|kayaknya|mungkin|soal|masalah|hal|terserah)\b/.test(low);
  const shortVague = original.length <= 100 && !/\d/.test(original);
  if (hasProject && (vagueCue || shortVague) && !doneMarker && !planMarker && !waitingMarker && !partnerAgreement && !partnerFound && !newPartnerInfo && !decisionMarker && !proposalProgress) {
    return { kind: 'ambiguous', reply: AMBIGUOUS_REPLY };
  }
  // Vague update messages without an explicit project keyword but with clear "info" cues are also clarified,
  // unless they are a request or casual chat (handled above).
  if (/\b(ada info|ada kabar|ada update|mau lapor|mau ngasih tau|mau kasih tau|mau cerita|ada sesuatu|ada yang baru)\b/.test(low) && !doneMarker) {
    return { kind: 'ambiguous', reply: AMBIGUOUS_REPLY };
  }
  return null;
}

export const PROJECT_UPDATE_CATEGORY_KEYS = Object.keys(PROJECT_UPDATE_CATEGORY_LABELS) as ProjectUpdateCategory[];

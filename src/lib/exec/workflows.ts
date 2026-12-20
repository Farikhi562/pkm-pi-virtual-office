/**
 * Predefined division workflows. Each one is a fixed, deterministic plan (no AI planning) that ends in real files which the
 * engine re-opens and verifies. Only document.write uses the free LLM, and only with the outputs of earlier steps as sources.
 */
import type { PlanStep } from './engine';

export interface Workflow { id: string; member: 'fauzan' | 'chantika' | 'dian' | 'fawwaz'; agentId: string; title: string; description: string; deliverables: string[]; needsSpreadsheet?: boolean; steps: (p: { artifactId?: number }) => PlanStep[] }

const doc = (n: number, title: string, brief: string, use: string[], format: 'docx' | 'pdf' = 'docx'): PlanStep[] => [
  { id: `s${n}`, tool: 'document.write', input: { title, brief, use }, why: 'Write the report from the recorded sources only' },
  { id: `s${n + 1}`, tool: 'document.create', input: { fromStep: `s${n}`, format }, why: `Save as .${format}` },
  { id: `s${n + 2}`, tool: 'document.verify', input: { fromStep: `s${n + 1}` }, why: 'Re-open the file and check headings/content' },
];
const sheet = (n: number, template: string, title: string, extra: Record<string, any> = {}): PlanStep[] => [
  { id: `s${n}`, tool: 'spreadsheet.create', input: { template, title, ...extra }, why: 'Build the Excel workbook (formulas + native charts)' },
  { id: `s${n + 1}`, tool: 'spreadsheet.verify', input: { fromStep: `s${n}` }, why: 'Recompute formulas and check charts' },
];

export const WORKFLOWS: Workflow[] = [
  // ---- Fauzan · Project Manager (coordinator)
  { id: 'pm.proposal_review', member: 'fauzan', agentId: 'coordinator', title: 'Review proposal vs panduan', description: 'Checks every proposal section against the official guideline (with page references), evidence coverage, and produces a gap analysis + evidence tracker.', deliverables: ['Gap analysis (.docx)', 'Evidence tracker (.xlsx)'],
    steps: () => [
      { id: 's1', tool: 'knowledge.retrieve', input: { topic: 'Sistematika Penulisan Isi Utama Proposal' }, why: 'Guideline structure' },
      { id: 's2', tool: 'knowledge.rules', input: { kinds: ['content', 'format', 'disqualification', 'evaluation'] }, why: 'Rules and evaluation criteria' },
      { id: 's3', tool: 'proposal.read', input: {}, why: 'Current proposal' },
      { id: 's4', tool: 'proposal.review', input: {}, why: 'Deterministic structure/evidence check' },
      { id: 's5', tool: 'evidence.coverage', input: {}, why: 'Evidence per section' },
      ...sheet(6, 'evidence_tracking', 'Pelacakan bukti proposal PKM-PI'),
      ...doc(8, 'Tinjauan Proposal terhadap Panduan PKM-PI', 'Per bagian proposal: persyaratan panduan (rujukan halaman), kondisi proposal kita, status Terpenuhi/Sebagian/Belum, bukti yang hilang, langkah perbaikan dan penanggung jawab. Jangan menyatakan proposal lolos.', ['s1', 's2', 's3', 's4', 's5']),
    ] },
  { id: 'pm.weekly_briefing', member: 'fauzan', agentId: 'coordinator', title: 'Briefing mingguan + risiko', description: 'Weekly briefing from the live records of all divisions: progress, risks, cross-division dependencies, decisions needed; plus a task tracker.', deliverables: ['Weekly briefing (.docx)', 'Task tracker (.xlsx)'],
    steps: () => [
      { id: 's1', tool: 'project.report', input: {}, why: 'Project status' },
      { id: 's2', tool: 'task.list', input: {}, why: 'All tasks' },
      { id: 's3', tool: 'ops.read', input: { days: 7 }, why: 'Operations this week' },
      { id: 's4', tool: 'finance.summary', input: {}, why: 'Budget status' },
      { id: 's5', tool: 'tech.read', input: {}, why: 'Technical status' },
      { id: 's6', tool: 'evidence.coverage', input: {}, why: 'Evidence gaps' },
      ...sheet(7, 'task_tracker', 'Pelacak tugas PKM-PI'),
      ...doc(9, 'Briefing Mingguan Proyek PKM-PI', 'Briefing untuk ketua: ringkasan progres per divisi, tugas terlambat (sebutkan kode TASK), risiko utama (dengan dasar data), ketergantungan antar-divisi, keputusan yang dibutuhkan, prioritas minggu depan. Hanya dari data sumber.', ['s1', 's2', 's3', 's4', 's5', 's6']),
    ] },
  { id: 'pm.executive_report', member: 'fauzan', agentId: 'coordinator', title: 'Laporan eksekutif lintas divisi', description: 'Delegates to every division agent, waits for their verified reports and consolidates them into one executive report (Word + PDF).', deliverables: ['Executive report (.docx)', 'Executive report (.pdf)'],
    steps: () => [
      { id: 's1', tool: 'project.report', input: {}, why: 'Project status' },
      { id: 's2', tool: 'agent.delegate', input: { agentId: 'operations', instruction: 'Ringkas operasional & mitra 14 hari terakhir dari data aplikasi: mitra, rapat, tindak lanjut, hambatan.' }, why: 'Operations input' },
      { id: 's3', tool: 'agent.delegate', input: { agentId: 'finance', instruction: 'Ringkas keuangan dari data aplikasi: realisasi vs RAB, pelanggaran aturan anggaran, bukti yang belum ada.' }, why: 'Finance input' },
      { id: 's4', tool: 'agent.delegate', input: { agentId: 'technical', instruction: 'Ringkas progres teknis dari data aplikasi: isu terbuka, bug, pengujian, rilis.' }, why: 'Technical input' },
      ...doc(5, 'Laporan Eksekutif PKM-PI', 'Laporan eksekutif: ringkasan satu paragraf, status per divisi, capaian, risiko & hambatan, keputusan yang dibutuhkan ketua. Sebutkan bila laporan suatu divisi gagal atau kosong.', ['s1', 's2', 's3', 's4']),
      { id: 's8', tool: 'document.create', input: { fromStep: 's5', format: 'pdf' }, why: 'PDF copy' },
      { id: 's9', tool: 'document.verify', input: { fromStep: 's8' }, why: 'Verify the PDF' },
    ] },
  // ---- Chantika · Operations
  { id: 'ops.partner_report', member: 'chantika', agentId: 'operations', title: 'Laporan mitra + tindak lanjut', description: 'Partner history workbook, follow-up tasks for overdue/due partners, and an operations report.', deliverables: ['Partner tracker (.xlsx)', 'Follow-up tasks', 'Operations report (.docx)'],
    steps: () => [
      { id: 's1', tool: 'ops.read', input: { days: 30 }, why: 'Partners, interactions, meetings' },
      ...sheet(2, 'partner_tracker', 'Pelacak Mitra PKM-PI'),
      { id: 's4', tool: 'ops.followup_tasks', input: { withinDays: 7 }, why: 'Create follow-up tasks (no duplicates)' },
      ...doc(5, 'Laporan Operasional & Mitra', 'Laporan operasional 30 hari: status tiap mitra, riwayat interaksi penting, tindak lanjut yang terlambat/jatuh tempo (sebutkan kode TASK yang dibuat), kegiatan & rapat, konten media sosial yang belum terbit, hambatan.', ['s1', 's4']),
    ] },
  { id: 'ops.meeting_report', member: 'chantika', agentId: 'operations', title: 'Laporan rapat minggu ini', description: 'Meeting report from the meeting records of the last 7 days (only what was recorded in the notes) with follow-up actions.', deliverables: ['Meeting report (.docx)'],
    steps: () => [
      { id: 's1', tool: 'ops.read', input: { days: 7 }, why: 'Meetings and notes' },
      { id: 's2', tool: 'task.list', input: { division: 'OPERATIONS' }, why: 'Open operations tasks' },
      ...doc(3, 'Laporan Rapat Mingguan', 'Untuk setiap rapat yang tercatat: judul, tanggal, peserta, pokok bahasan dan keputusan HANYA dari catatan rapat; lalu daftar tindak lanjut dan penanggung jawab. Jika catatan kosong, tulis bahwa notulen belum diisi.', ['s1', 's2']),
    ] },
  { id: 'ops.weekly_instagram', member: 'chantika', agentId: 'operations', title: 'Konten Instagram mingguan', description: 'Reads the project data of the last 14 days, writes the caption, then makes a feed image and a Reel (brand template; AI background only if the free image service is connected), verifies both files and saves two drafts in Social Media. Nothing is posted: publishing needs approval in Approvals.', deliverables: ['Instagram image (.jpg)', 'Reel (.mp4)', '2 drafts in Social Media (not posted)'],
    steps: () => [
      { id: 'opsRead', tool: 'ops.read', input: { days: 14 }, why: 'Partners, meetings and activities (source of facts)' },
      { id: 'projectData', tool: 'project.report', input: {}, why: 'Project status (source of facts)' },
      { id: 'compose', tool: 'social.compose', input: { brief: 'Konten Instagram mingguan: ceritakan perkembangan tim PKM-PI minggu ini dan langkah berikutnya, hanya dari data sumber. Slide pertama = pembuka, terakhir = ajakan.', use: ['opsRead', 'projectData'], slides: 4 }, why: 'Caption, headline and slides from project data' },
      { id: 'feedImage', tool: 'media.image', input: { fromStep: 'compose', size: '1080x1350', mode: 'auto' }, why: 'Feed image (AI background if available, otherwise canvas template)' },
      { id: 'verifyImage', tool: 'media.verify', input: { fromStep: 'feedImage' }, why: 'Re-open the image and check size / content' },
      { id: 'draftImage', tool: 'social.draft', input: { fromStep: 'compose', mediaFromStep: 'feedImage', format: 'post' }, why: 'Draft in Social Media (not posted)' },
      { id: 'makeReel', tool: 'media.video', input: { fromStep: 'compose', durationSec: 15 }, why: 'Reel from the slides (ffmpeg, MP4 H.264 1080x1920)' },
      { id: 'verifyReel', tool: 'media.verify', input: { fromStep: 'makeReel' }, why: 'Probe the video: duration, resolution, codec, decode' },
      { id: 'draftReel', tool: 'social.draft', input: { fromStep: 'compose', titleSuffix: ' (Reel)', mediaFromStep: 'makeReel', format: 'reel' }, why: 'Draft in Social Media (not posted)' },
    ] },
  // ---- Dian · Finance
  { id: 'fin.import_expenses', member: 'dian', agentId: 'finance', title: 'Impor & validasi pengeluaran', description: 'Reads the uploaded expense sheet, validates it (missing values, duplicates, unusual values), maps it to the ledger, asks Dian to approve the import, then builds the RAB-vs-realisation workbook and report.', deliverables: ['Validation workbook (.xlsx)', 'Budget workbook (.xlsx)', 'Finance report (.docx)', 'Ledger import (after approval)'], needsSpreadsheet: true,
    steps: ({ artifactId }) => [
      { id: 's1', tool: 'spreadsheet.read', input: artifactId ? { artifactId } : {}, why: 'Read the uploaded file' },
      { id: 's2', tool: 'spreadsheet.analyze', input: { artifactId: '$s1.artifactId' }, why: 'Validate data' },
      { id: 's3', tool: 'spreadsheet.import_preview', input: { artifactId: '$s1.artifactId' }, why: 'Map to ledger, find duplicates' },
      { id: 's4', tool: 'spreadsheet.import_commit', input: { artifactId: '$s1.artifactId' }, why: 'Ledger change — needs approval' },
      { id: 's5', tool: 'finance.summary', input: {}, why: 'Totals, RAB limits (deterministic)' },
      { id: 's6', tool: 'knowledge.rules', input: { kinds: ['budget'] }, why: 'Budget rules from the guideline' },
      ...sheet(7, 'analysis', 'Validasi data pengeluaran', { fromStep: 's2' }),
      ...sheet(9, 'budget', 'Anggaran vs Realisasi PKM-PI'),
      ...doc(11, 'Laporan Keuangan PKM-PI', 'Laporan keuangan: hasil validasi data unggahan, transaksi yang diimpor/ditolak, anggaran vs realisasi per kategori, batas RAB dan pelanggarannya (rujukan panduan), bukti yang belum ada, rekomendasi. Salin angka dari sumber; jangan menghitung sendiri.', ['s2', 's3', 's4', 's5', 's6']),
    ] },
  { id: 'fin.budget_report', member: 'dian', agentId: 'finance', title: 'Laporan anggaran vs realisasi', description: 'Budget comparison workbook (formulas, native charts) and a finance report from the ledger, checked against the guideline budget rules.', deliverables: ['Budget workbook (.xlsx)', 'Finance report (.docx)'],
    steps: () => [
      { id: 's1', tool: 'finance.summary', input: {}, why: 'Totals and rule checks' },
      { id: 's2', tool: 'knowledge.rules', input: { kinds: ['budget'] }, why: 'Budget rules' },
      ...sheet(3, 'budget', 'Anggaran vs Realisasi PKM-PI'),
      ...doc(5, 'Laporan Anggaran vs Realisasi', 'Anggaran vs realisasi per kategori, persentase penyerapan, pelanggaran aturan anggaran (rujukan panduan), transaksi tanpa bukti, rekomendasi. Salin angka dari sumber.', ['s1', 's2', 's3']),
    ] },
  // ---- Fawwaz · Technical
  { id: 'tech.backlog_report', member: 'fawwaz', agentId: 'technical', title: 'Backlog + laporan pengujian', description: 'Technical backlog workbook (issues, tests, releases with charts) and a testing/progress report.', deliverables: ['Backlog workbook (.xlsx)', 'Testing report (.docx)'],
    steps: () => [
      { id: 's1', tool: 'tech.read', input: {}, why: 'Issues, tests, deployments' },
      { id: 's2', tool: 'task.list', input: { division: 'TECHNICAL' }, why: 'Technical tasks' },
      ...sheet(3, 'tech_backlog', 'Backlog Teknis PKM-PI'),
      ...doc(5, 'Laporan Pengujian & Backlog Teknis', 'Laporan teknis: isu per status/prioritas (kode TI-), bug terbuka, fitur selesai tanpa hasil uji (harus diuji), riwayat rilis, rencana backlog berikutnya.', ['s1', 's2']),
    ] },
  { id: 'tech.requirements', member: 'fawwaz', agentId: 'technical', title: 'Dokumen kebutuhan & teknis', description: 'Software requirements / development documentation drafted from the proposal content and the recorded technical issues.', deliverables: ['Requirements document (.docx)'],
    steps: () => [
      { id: 's1', tool: 'proposal.read', input: {}, why: 'Proposal content (product description)' },
      { id: 's2', tool: 'tech.read', input: {}, why: 'Recorded requirements/issues' },
      ...doc(3, 'Dokumen Kebutuhan Perangkat Lunak', 'Dokumen kebutuhan: tujuan produk (dari proposal), pengguna, kebutuhan fungsional & non-fungsional (dari isu tercatat), status implementasi per kebutuhan, rencana pengujian. Tandai bagian yang belum ada datanya.', ['s1', 's2']),
    ] },
];
export const workflow = (id: string) => WORKFLOWS.find((w) => w.id === id);

/**
 * Plain-language guidance shown across the app.
 *
 * Every sentence here is based on what the code actually does. When a capability is limited
 * (approval required, publishing not automatic, media may fall back to a template) it is said
 * explicitly so the interface never promises more than the system can deliver.
 */

export interface GuideModule {
  /** Key used by <PageIntro module="…"> and /guide#<key> */
  key: string;
  href: string;
  nav: string;
  title: string;
  group: string;
  /** One sentence: what this feature is. */
  what: string;
  /** When a team member should open it. */
  when: string;
  /** Real, ordered steps. */
  steps: string[];
  /** A realistic example request. */
  example: string;
  /** What the user actually receives. */
  result: string;
  /** Optional honest limitation. */
  note?: string;
}

export const GUIDE_GROUPS = [
  { id: 'utama', label: 'Mulai di sini' },
  { id: 'pekerjaan', label: 'Pekerjaan tim' },
  { id: 'ai', label: 'Bekerja dengan AI' },
  { id: 'hasil', label: 'Dokumen, data & konten' },
  { id: 'proyek', label: 'Data proyek' },
  { id: 'pesan', label: 'Pesan & perintah' },
  { id: 'pengaturan', label: 'Tim & pengaturan' },
] as const;

export const MODULES: Record<string, GuideModule> = {
  dashboard: {
    key: 'dashboard', href: '/dashboard', nav: 'Dashboard', title: 'Dashboard — pusat aktivitas tim', group: 'utama',
    what: 'Ringkasan pekerjaanmu, pekerjaan AI yang sedang berjalan, hasil terbaru, dan persetujuan yang menunggu.',
    when: 'Setiap kali masuk ke aplikasi, mulai dari sini untuk tahu apa yang perlu dikerjakan hari ini.',
    steps: [
      'Baca bagian “Pekerjaan saya” dan “Menunggu persetujuan”.',
      'Pilih salah satu tombol di “Mulai pekerjaan” sesuai kebutuhan.',
      'Buka sidebar bila membutuhkan menu lain; setiap halaman punya panduan singkat di bagian atas.',
    ],
    example: 'Pagi hari: buka Dashboard, lihat dua tugas yang mendekati tenggat, lalu tekan “Buat dokumen”.',
    result: 'Kamu tahu prioritas hari ini tanpa harus membuka semua menu.',
  },
  office: {
    key: 'office', href: '/office', nav: 'Ruang Kantor', title: 'Ruang Kantor — melihat AI bekerja', group: 'utama',
    what: 'Kantor virtual 3D/2D yang menunjukkan posisi dan status lima asisten AI saat bekerja.',
    when: 'Ingin melihat sekilas siapa yang bekerja, menunggu persetujuan, atau menganggur — dan memberi perintah langsung.',
    steps: [
      'Klik karakter atau pilih nama agen di bagian bawah.',
      'Baca statusnya di panel kanan, lalu tulis instruksi.',
      'Pantau perjalanan agen ke meja; hasil lengkapnya muncul di Pekerjaan AI.',
    ],
    example: 'Klik Raka di ruang Operations, lalu minta ringkasan tindak lanjut mitra minggu ini.',
    result: 'Gambaran visual pekerjaan AI dan jalan cepat untuk memberi tugas.',
    note: 'Tampilan 2D tersedia lewat tombol grid di kanan atas, termasuk saat perangkat tidak mendukung 3D.',
  },
  agents: {
    key: 'agents', href: '/agents', nav: 'AI Agents', title: 'AI Agents — asisten AI tim', group: 'ai',
    what: 'Tempat memberikan pekerjaan kepada lima asisten AI yang membantu operasional tim.',
    when: 'Kamu ingin AI membantu menulis, menganalisis, membuat tugas, atau menyiapkan bahan pekerjaan.',
    steps: [
      'Pilih agen yang sesuai dengan pekerjaannya (profil lengkap ada di halaman ini).',
      'Tulis instruksi yang jelas: hasil apa, untuk siapa, dari data mana, dan batas waktunya.',
      'Kirim, lalu pantau status pekerjaan.',
      'Periksa hasil di halaman agen atau di Pekerjaan AI.',
    ],
    example: 'Raka, bantu buat materi konten Instagram tentang perkembangan kegiatan minggu ini.',
    result: 'Jawaban atau laporan, draf konten, tugas baru, atau file — sesuai izin agen.',
    note: 'AI tidak mengirim pesan ke luar, memublikasikan konten, atau mengubah catatan keuangan tanpa persetujuan manusia.',
  },
  executions: {
    key: 'executions', href: '/executions', nav: 'Pekerjaan AI', title: 'Pekerjaan AI — dari instruksi sampai file', group: 'ai',
    what: 'Pusat pekerjaan AI bertahap: instruksi dipecah menjadi langkah, tool dijalankan, file dibuat lalu diperiksa.',
    when: 'Pekerjaan butuh beberapa langkah atau menghasilkan file (dokumen, Excel, gambar, video), bukan sekadar tanya-jawab.',
    steps: [
      'Pilih agen dan tulis instruksi, atau pilih workflow divisi yang sudah disiapkan.',
      'Kirim; AI menyusun rencana dan menjalankan langkahnya.',
      'Bila menunggu persetujuan, buka Persetujuan. Bila AI butuh jawaban, isi di halaman pekerjaan.',
      'Unduh hasil yang sudah berstatus terverifikasi.',
    ],
    example: 'Buat laporan rapat minggu ini dari catatan rapat, lalu simpan sebagai Word.',
    result: 'File .docx/.xlsx/.pdf/.jpg/.mp4 yang sudah diperiksa, atau status jelas bila gagal atau hanya sebagian berhasil.',
    note: 'Workflow divisi hanya dapat dijalankan oleh pemilik workflow atau ketua tim. Detail teknis langkah tetap tersedia di halaman ini.',
  },
  tasks: {
    key: 'tasks', href: '/tasks', nav: 'Tugas', title: 'Tugas — daftar pekerjaan bersama', group: 'pekerjaan',
    what: 'Daftar tugas tim dan AI dengan penanggung jawab, tenggat, prioritas, dan hambatan.',
    when: 'Ada pekerjaan yang perlu diingat, dibagi, dan dipantau sampai selesai.',
    steps: [
      'Buat tugas di panel “Tugas baru”: judul, penanggung jawab, prioritas, tenggat.',
      'Buka sebuah tugas untuk mengubah status atau mencatat hambatan.',
      'Gunakan filter “Tugas saya” untuk melihat pekerjaanmu sendiri.',
    ],
    example: 'Buat tugas “Wawancara mitra Warung Cirebonan”, penanggung jawab Chantika, tenggat Jumat.',
    result: 'Tugas tercatat, muncul di Dashboard, dan bisa dipantau seluruh tim.',
  },
  approvals: {
    key: 'approvals', href: '/approvals', nav: 'Persetujuan', title: 'Persetujuan — keputusan manusia', group: 'pekerjaan',
    what: 'Tempat manusia memeriksa dan menyetujui tindakan penting yang diajukan AI atau anggota tim.',
    when: 'Ada perubahan keuangan, pengiriman pesan ke luar, publikasi konten, atau tindakan berisiko yang menunggu keputusan.',
    steps: [
      'Baca ringkasan dan rincian permintaan.',
      'Cocokkan dengan data atau bukti yang benar.',
      'Tekan Setujui untuk menjalankan, atau Tolak untuk menolak.',
    ],
    example: 'Setujui impor 12 transaksi pengeluaran setelah mencocokkan dengan bukti.',
    result: 'Tindakan hanya dijalankan setelah disetujui; keputusan tercatat di riwayat.',
    note: 'Hanya anggota dengan hak persetujuan untuk bidang tersebut yang dapat memutuskan.',
  },
  knowledge: {
    key: 'knowledge', href: '/knowledge', nav: 'Basis Pengetahuan', title: 'Basis Pengetahuan — sumber aturan tim', group: 'ai',
    what: 'Panduan resmi PKM-PI dan dokumen tim yang dipakai AI untuk menjawab dengan rujukan halaman.',
    when: 'Butuh aturan, format proposal, atau dokumen referensi; ingin mengunggah panduan agar bisa dipakai AI.',
    steps: [
      'Cari kata kunci di kotak pencarian.',
      'Buka dokumen untuk membaca halaman tertentu.',
      'Unggah PDF/dokumen baru di panel “Unggah dokumen” dan pilih jenisnya.',
    ],
    example: 'Cari “batas biaya iklan sosial media” untuk memeriksa aturan anggaran.',
    result: 'Kutipan dengan rujukan dokumen dan halaman, bukan jawaban tanpa sumber.',
    note: 'Hanya ketua tim yang dapat menjadikan sebuah dokumen sebagai panduan resmi aktif.',
  },
  evidence: {
    key: 'evidence', href: '/evidence', nav: 'Bukti Pendukung', title: 'Bukti Pendukung — dasar proposal', group: 'ai',
    what: 'Vault bukti nyata (wawancara, foto, dokumen mitra) yang mendukung setiap bagian proposal.',
    when: 'Mengumpulkan bukti lapangan atau memeriksa bagian proposal yang belum punya bukti.',
    steps: [
      'Tambah bukti di panel kanan: judul, kategori, tanggal, sumber, file atau catatan.',
      'Hubungkan bukti ke bagian proposal.',
      'Minta anggota tim memverifikasi; hanya bukti terverifikasi yang dihitung sebagai dukungan.',
    ],
    example: 'Unggah foto dan catatan wawancara pemilik warung untuk bagian 1.2.',
    result: 'Peta cakupan bukti per bagian proposal beserta status verifikasinya.',
  },
  documents: {
    key: 'documents', href: '/documents', nav: 'Dokumen', title: 'Dokumen — laporan & notulen', group: 'hasil',
    what: 'Kumpulan dokumen tim (Word, PDF, Markdown) dan tempat meminta AI menulis dokumen baru.',
    when: 'Butuh laporan, notulen, ringkasan, atau dokumen lain yang bisa diunduh.',
    steps: [
      'Tulis instruksi di panel “Buat dokumen dengan AI”.',
      'Pantau prosesnya di halaman Pekerjaan AI.',
      'Unduh file dari daftar dokumen setelah selesai.',
    ],
    example: 'Buat notulen rapat mingguan dari catatan rapat 7 hari terakhir.',
    result: 'File .docx/.pdf yang sudah diperiksa. Bila gagal, tidak ada file palsu yang ditampilkan.',
    note: 'Dokumen baru dibuat melalui workflow Lumi/Nara; dokumen lama tetap bisa diunduh kapan saja.',
  },
  files: {
    key: 'files', href: '/files', nav: 'Semua File', title: 'Semua File — hasil kerja tim', group: 'hasil',
    what: 'Semua file yang diunggah atau dihasilkan AI: dokumen, Excel, gambar, dan video.',
    when: 'Ingin mencari, memeriksa, atau mengunduh hasil pekerjaan.',
    steps: [
      'Saring berdasarkan jenis file.',
      'Buka detail untuk melihat asal file dan status verifikasi.',
      'Unduh atau buka pratinjau.',
    ],
    example: 'Cari gambar Instagram terbaru yang dihasilkan Raka.',
    result: 'Daftar file dengan sumber, status verifikasi, dan tautan unduh.',
  },
  excel: {
    key: 'excel', href: '/excel', nav: 'Excel', title: 'Excel — data & anggaran', group: 'hasil',
    what: 'Tempat mengunggah, membaca, membuat, dan memverifikasi workbook Excel asli.',
    when: 'Butuh RAB, rekap pengeluaran, pelacakan tugas/bukti, atau analisis data spreadsheet.',
    steps: [
      'Unggah file .xlsx/.csv, atau pilih template di “Buat workbook sekarang”.',
      'Buka workbook untuk melihat sheet dan analisis.',
      'Unduh hasil; file asli tidak pernah ditimpa.',
    ],
    example: 'Buat workbook “Anggaran vs Realisasi” dari data keuangan aplikasi.',
    result: 'File .xlsx dengan formula dan grafik yang dihitung ulang lalu diverifikasi.',
  },
  social: {
    key: 'social', href: '/social', nav: 'Media Sosial', title: 'Media Sosial — dari ide sampai terbit', group: 'hasil',
    what: 'Perencanaan dan pengelolaan konten: ide, caption, gambar/video, draft, review, approval, publikasi.',
    when: 'Ingin membuat konten Instagram, menjadwalkan, memeriksa hasil, atau meminta izin publikasi.',
    steps: [
      'Tulis judul dan caption di “Buat konten baru”, atau jalankan workflow konten mingguan di Studio Konten.',
      'Pratinjau gambar/video dan periksa status verifikasinya.',
      'Ubah status ke review, minta approval, lalu publikasikan setelah disetujui.',
    ],
    example: 'Buat konten Instagram tentang perkembangan kegiatan minggu ini.',
    result: 'Draft konten dengan media yang bisa dipratinjau. Tidak ada publikasi tanpa persetujuan manusia.',
    note: 'Jika pembuatan gambar/video gagal, sistem menampilkan error dan tidak menampilkan hasil palsu.',
  },
  intelligence: {
    key: 'intelligence', href: '/intelligence', nav: 'Analisis Proyek', title: 'Analisis Proyek — risiko & langkah berikutnya', group: 'pekerjaan',
    what: 'Analisis risiko, ketergantungan tugas, milestone, dan rekomendasi langkah berikutnya.',
    when: 'Ingin tahu pekerjaan mana yang berisiko terlambat atau apa yang harus dikerjakan berikutnya.',
    steps: [
      'Lihat tab Ringkasan risiko untuk daftar risiko.',
      'Buka “Apa langkah berikutnya?” untuk rekomendasi.',
      'Buat briefing harian, atau atur dependensi dan milestone.',
    ],
    example: 'Lihat tugas yang berisiko karena bergantung pada tugas lain yang belum selesai.',
    result: 'Daftar risiko dengan alasan berbasis aturan dan rekomendasi yang bisa diubah menjadi tugas.',
  },
  proposal: {
    key: 'proposal', href: '/proposal', nav: 'Proposal', title: 'Proposal — 22 bagian PKM-PI', group: 'proyek',
    what: 'Pelacak seluruh bagian proposal: status tulisan, penanggung jawab, dan bukti pendukung.',
    when: 'Menulis atau memeriksa kelengkapan proposal sebelum dikumpulkan.',
    steps: [
      'Buka bagian proposal yang menjadi tanggung jawabmu.',
      'Tulis atau ubah isi, lalu simpan.',
      'Periksa status bukti dan minta review ketua tim.',
    ],
    example: 'Lengkapi bagian 1.3 tentang proses identifikasi masalah bersama mitra.',
    result: 'Proposal dengan progres terukur dan bukti yang tertaut.',
  },
  finance: {
    key: 'finance', href: '/finance', nav: 'Keuangan', title: 'Keuangan — RAB & realisasi', group: 'proyek',
    what: 'RAB, realisasi pengeluaran, aturan anggaran, dan bukti transaksi.',
    when: 'Menyusun anggaran, mencatat pengeluaran, atau memeriksa kepatuhan aturan.',
    steps: [
      'Tambahkan item RAB atau catat transaksi.',
      'Periksa bagian “Budget rule checks”.',
      'Lampirkan bukti dan minta persetujuan bila diperlukan.',
    ],
    example: 'Catat pembelian kardus Rp150.000 dan lampirkan foto struk.',
    result: 'Total anggaran, sisa, dan pelanggaran aturan yang dihitung oleh aplikasi.',
  },
  operations: {
    key: 'operations', href: '/operations', nav: 'Operasional', title: 'Operasional — rapat & kegiatan', group: 'proyek',
    what: 'Jadwal rapat, kegiatan operasional, dan dokumentasi tim.',
    when: 'Mengatur rapat, mencatat notulen, atau melacak kegiatan.',
    steps: [
      'Jadwalkan rapat dengan tanggal, peserta, dan agen AI bila perlu.',
      'Isi notulen setelah rapat.',
      'Perbarui status kegiatan.',
    ],
    example: 'Jadwalkan rapat koordinasi mitra Jumat pukul 19.00 lewat Google Meet.',
    result: 'Jadwal dan notulen tersimpan; laporan rapat bisa dibuat oleh AI.',
  },
  partners: {
    key: 'partners', href: '/partners', nav: 'Mitra', title: 'Mitra — hubungan & tindak lanjut', group: 'proyek',
    what: 'Data mitra, riwayat interaksi, dan jadwal tindak lanjut.',
    when: 'Mencari mitra baru, mencatat komunikasi, atau mengingat follow-up.',
    steps: [
      'Tambah mitra di panel kanan.',
      'Catat setiap interaksi.',
      'Tetapkan tanggal follow-up berikutnya.',
    ],
    example: 'Catat kunjungan ke Warung Cirebonan dan follow-up Minggu depan.',
    result: 'Riwayat mitra yang rapi dan pengingat follow-up di Dashboard.',
  },
  tech: {
    key: 'tech', href: '/tech', nav: 'Teknis', title: 'Teknis — backlog & pengujian', group: 'proyek',
    what: 'Backlog teknis: fitur, bug, pengujian, dan riwayat rilis.',
    when: 'Mencatat pekerjaan pengembangan atau masalah teknis.',
    steps: [
      'Buat issue dengan tipe dan prioritas.',
      'Perbarui status dan hasil uji.',
      'Catat rilis setelah deploy.',
    ],
    example: 'Catat bug tombol upload dan hasil pengujian setelah diperbaiki.',
    result: 'Backlog yang bisa dilaporkan AI menjadi laporan teknis.',
  },
  omnichannel: {
    key: 'omnichannel', href: '/omnichannel', nav: 'Pesan Masuk', title: 'Pesan Masuk — Telegram, WhatsApp, Instagram', group: 'pesan',
    what: 'Percakapan Telegram, WhatsApp, dan Instagram dalam satu tempat.',
    when: 'Membalas pesan mitra atau memantau percakapan tim.',
    steps: [
      'Pilih percakapan.',
      'Baca pesan dan tentukan pemilik serta statusnya.',
      'Tulis balasan; pesan ke kontak luar menunggu persetujuan.',
    ],
    example: 'Balas pertanyaan mitra tentang jadwal kunjungan.',
    result: 'Percakapan tercatat dan balasan terkirim hanya setelah aturan dan persetujuan terpenuhi.',
  },
  command: {
    key: 'command', href: '/command', nav: 'Terminal Perintah', title: 'Terminal Perintah — bekerja lewat teks', group: 'pesan',
    what: 'Terminal untuk menjalankan operasi aplikasi dengan perintah teks.',
    when: 'Kamu sudah nyaman dengan perintah dan ingin bekerja lebih cepat.',
    steps: [
      'Ketik /help untuk daftar perintah.',
      'Jalankan perintah seperti /intel risks.',
      'Baca hasilnya.',
    ],
    example: '/evidence coverage',
    result: 'Hasil operasi nyata, sama seperti menjalankannya lewat menu.',
  },
  notifications: {
    key: 'notifications', href: '/notifications', nav: 'Notifikasi', title: 'Notifikasi — pemberitahuan untukmu', group: 'pesan',
    what: 'Pesan penting untukmu: persetujuan yang menunggu, tugas baru, atau hasil pekerjaan AI yang sudah selesai.',
    when: 'Saat ikon lonceng di pojok kanan atas menampilkan titik merah.',
    steps: [
      'Klik ikon lonceng di pojok kanan atas.',
      'Baca notifikasi lalu tekan “open” untuk menuju halaman terkait.',
      'Tekan “Tandai semua dibaca” setelah selesai.',
    ],
    example: 'Notifikasi bahwa pekerjaan AI sudah selesai dan file siap diunduh.',
    result: 'Kamu tidak melewatkan persetujuan atau hasil penting.',
  },
  integrations: {
    key: 'integrations', href: '/integrations', nav: 'Koneksi Aplikasi', title: 'Koneksi Aplikasi — Telegram & lainnya', group: 'pengaturan',
    what: 'Menghubungkan aplikasi dengan Telegram, WhatsApp, Instagram, dan OneDrive.',
    when: 'Ingin memakai bot Telegram, mengirim pesan resmi, atau mengimpor Excel dari OneDrive.',
    steps: [
      'Buka kartu layanan yang ingin dihubungkan.',
      'Ikuti langkah setup yang tersedia.',
      'Simpan, lalu jalankan pengecekan.',
    ],
    example: 'Hubungkan bot Telegram agar tim bisa memberi perintah lewat chat.',
    result: 'Status koneksi yang jelas. Fitur utama tetap berjalan tanpa integrasi opsional.',
    note: 'Hanya ketua tim yang dapat mengubah kredensial integrasi.',
  },
  providers: {
    key: 'providers', href: '/settings/providers', nav: 'Pengaturan AI', title: 'Pengaturan AI — penyedia gratis', group: 'pengaturan',
    what: 'Pengaturan penyedia AI gratis yang dipakai para agen.',
    when: 'Agen menunggu penyedia, atau kamu ingin memeriksa kesehatan AI.',
    steps: [
      'Periksa status tiap penyedia.',
      'Isi kunci API gratis bila diperlukan.',
      'Jalankan health check.',
    ],
    example: 'Tambahkan kunci Gemini gratis agar Lumi tetap bisa bekerja saat Ollama mati.',
    result: 'Agen dapat berjalan. Bila tidak ada penyedia, pekerjaan menunggu — bukan mengarang jawaban.',
  },
  team: {
    key: 'team', href: '/team', nav: 'Tim', title: 'Tim — anggota & peran', group: 'pengaturan',
    what: 'Daftar anggota manusia, peran, tanggung jawab, dan tautan undangan.',
    when: 'Melihat siapa mengerjakan apa atau mengundang anggota baru.',
    steps: [
      'Lihat kartu anggota dan tanggung jawabnya.',
      'Ketua tim dapat membuat tautan undangan.',
      'Kirim tautan secara pribadi kepada anggota.',
    ],
    example: 'Buat tautan undangan untuk anggota baru.',
    result: 'Anggota bergabung dengan akun sendiri; tidak ada password bersama.',
  },
  activity: {
    key: 'activity', href: '/activity', nav: 'Riwayat Aktivitas', title: 'Riwayat Aktivitas — jejak tindakan', group: 'pengaturan',
    what: 'Riwayat tindakan penting oleh anggota, AI, dan sistem.',
    when: 'Ingin menelusuri siapa melakukan apa dan kapan.',
    steps: [
      'Buka halaman ini.',
      'Cari berdasarkan waktu atau jenis tindakan.',
      'Gunakan detailnya untuk pemeriksaan.',
    ],
    example: 'Periksa kapan file laporan terakhir dibuat.',
    result: 'Jejak audit yang bisa diperiksa.',
  },
  guide: {
    key: 'guide', href: '/guide', nav: 'Panduan', title: 'Panduan Penggunaan', group: 'utama',
    what: 'Panduan lengkap seluruh menu, tutorial langkah demi langkah, contoh instruksi, dan FAQ.',
    when: 'Baru bergabung, lupa cara memakai fitur, atau ingin mengulang onboarding.',
    steps: [
      'Pilih topik di daftar isi.',
      'Ikuti langkah dan contoh instruksinya.',
      'Buka onboarding ulang bila perlu.',
    ],
    example: 'Baca bagian “Membuat dokumen, gambar, dan video” sebelum mencoba.',
    result: 'Kamu dapat memakai semua fitur tanpa menebak-nebak.',
  },
};

export interface StatusHelp {
  key: string;
  label: string;
  meaning: string;
  tone: 'amber' | 'blue' | 'violet' | 'red' | 'green' | 'gray';
}

export const EXECUTION_STATUSES: StatusHelp[] = [
  { key: 'QUEUED', label: 'Menunggu giliran', meaning: 'Pekerjaan sudah diterima tetapi belum mulai dikerjakan.', tone: 'amber' },
  { key: 'PLANNING', label: 'Menyusun rencana', meaning: 'AI sedang memecah instruksi menjadi langkah-langkah.', tone: 'violet' },
  { key: 'EXECUTING', label: 'Sedang dikerjakan', meaning: 'Langkah-langkah sedang dijalankan dan file mulai dibuat.', tone: 'blue' },
  { key: 'VERIFYING', label: 'Memeriksa hasil', meaning: 'File hasil dibuka ulang dan diperiksa sebelum diserahkan.', tone: 'violet' },
  { key: 'WAITING_APPROVAL', label: 'Menunggu persetujuan', meaning: 'Ada tindakan yang membutuhkan keputusan manusia di halaman Persetujuan.', tone: 'amber' },
  { key: 'WAITING_INPUT', label: 'Butuh jawabanmu', meaning: 'AI membutuhkan informasi atau file tambahan untuk melanjutkan.', tone: 'amber' },
  { key: 'BLOCKED', label: 'Terhenti sementara', meaning: 'Pekerjaan berhenti sementara (misalnya penyedia AI tidak tersedia); progres disimpan.', tone: 'red' },
  { key: 'COMPLETED', label: 'Selesai', meaning: 'Semua langkah selesai dan hasil sudah diverifikasi.', tone: 'green' },
  { key: 'PARTIAL', label: 'Sebagian berhasil', meaning: 'Hanya sebagian hasil yang berhasil. Yang ditampilkan hanya file yang benar-benar ada.', tone: 'amber' },
  { key: 'FAILED', label: 'Gagal', meaning: 'Pekerjaan tidak selesai dan tidak ada hasil yang disimpan.', tone: 'red' },
  { key: 'CANCELLED', label: 'Dibatalkan', meaning: 'Pekerjaan dihentikan oleh pengguna.', tone: 'gray' },
  { key: 'WAITING_PROVIDER', label: 'Menunggu penyedia AI', meaning: 'Semua penyedia AI gratis sedang tidak tersedia; pekerjaan akan dicoba lagi.', tone: 'amber' },
];

export const SOCIAL_STATUSES_HELP: StatusHelp[] = [
  { key: 'idea', label: 'Ide', meaning: 'Baru berupa gagasan; belum ada caption atau media.', tone: 'gray' },
  { key: 'draft', label: 'Draf', meaning: 'Caption dan/atau media sudah disiapkan, belum diperiksa.', tone: 'blue' },
  { key: 'review', label: 'Review', meaning: 'Siap diperiksa anggota tim; belum boleh terbit.', tone: 'violet' },
  { key: 'approved', label: 'Disetujui', meaning: 'Sudah disetujui manusia dan boleh dipublikasikan.', tone: 'green' },
  { key: 'published', label: 'Terbit', meaning: 'Sudah dipublikasikan; tautan publikasi tersimpan bila tersedia.', tone: 'green' },
];

export interface AgentGuide {
  id: string;
  name: string;
  role: string;
  short: string;
  supports: string;
  responsibilities: string[];
  canDo: string[];
  cannotDo: string[];
  prompts: string[];
}

export const AGENT_GUIDES: Record<string, AgentGuide> = {
  coordinator: {
    id: 'coordinator', name: 'Lumi', role: 'Koordinator proyek', short: 'Menyatukan pekerjaan semua divisi dan menyiapkan laporan.',
    supports: 'Seluruh tim (terutama ketua tim)',
    responsibilities: ['Membaca data seluruh divisi', 'Mencari tugas terlambat, terhambat, dan bentrok tenggat', 'Menyusun laporan dan briefing', 'Mendelegasikan sub-tugas kepada agen lain'],
    canDo: ['Membuat tugas', 'Menyusun laporan/briefing', 'Membaca proposal, bukti, keuangan, operasional, dan teknis', 'Meminta Raka/Sena/Bima mengerjakan bagian tertentu', 'Menyiapkan draf konten media sosial'],
    cannotDo: ['Mengubah catatan keuangan tanpa persetujuan', 'Memublikasikan konten atau mengirim pesan ke luar tanpa persetujuan', 'Mengarang data yang tidak ada di catatan tim'],
    prompts: [
      'Lumi, koordinasikan pembuatan laporan kegiatan mingguan dari data tim.',
      'Lumi, bantu analisis progres tugas tim dan tunjukkan yang berisiko terlambat.',
      'Lumi, minta Raka merangkum tindak lanjut mitra lalu buat laporan eksekutif.',
    ],
  },
  operations: {
    id: 'operations', name: 'Raka', role: 'Operasional & kemitraan', short: 'Membantu urusan mitra, rapat, tindak lanjut, dan konten media sosial.',
    supports: 'Chantika (Operations)',
    responsibilities: ['Menyusun draf komunikasi mitra', 'Mengatur tindak lanjut dan agenda rapat', 'Merangkum kegiatan operasional', 'Menyiapkan konten dan media sosial'],
    canDo: ['Membaca data mitra, rapat, dan kegiatan', 'Membuat tugas tindak lanjut', 'Menulis caption dan menyusun slide konten', 'Membuat gambar, carousel, dan video Reel', 'Menyimpan draf konten (belum terbit)'],
    cannotDo: ['Mengirim pesan ke mitra tanpa persetujuan', 'Memublikasikan konten tanpa persetujuan', 'Membuat data mitra atau angka yang tidak tercatat'],
    prompts: [
      'Raka, bantu buat materi konten Instagram tentang perkembangan kegiatan minggu ini.',
      'Raka, rangkum tindak lanjut mitra yang terlambat dan buat tugasnya.',
      'Raka, siapkan agenda rapat koordinasi mitra Jumat besok.',
    ],
  },
  product: {
    id: 'product', name: 'Nara', role: 'Manajemen produk', short: 'Membantu memecah tujuan menjadi tugas dan meninjau proposal.',
    supports: 'Fauzan (ketua tim)',
    responsibilities: ['Memecah tujuan menjadi tugas', 'Menganalisis progres dan ketergantungan', 'Meninjau proposal terhadap panduan', 'Menyusun rekomendasi prioritas'],
    canDo: ['Meninjau proposal dengan rujukan halaman panduan', 'Membuat tugas', 'Menganalisis risiko dan prioritas', 'Menyusun ringkasan proyek'],
    cannotDo: ['Mengubah keuangan', 'Memublikasikan konten', 'Menyatakan proposal lolos seleksi'],
    prompts: [
      'Nara, pecah target menyelesaikan BAB 1 menjadi tugas mingguan.',
      'Nara, tinjau bagian proposal yang belum punya bukti.',
      'Nara, apa prioritas tim minggu ini?',
    ],
  },
  finance: {
    id: 'finance', name: 'Sena', role: 'Keuangan', short: 'Membantu membaca RAB, pengeluaran, dan aturan anggaran.',
    supports: 'Dian (Finance)',
    responsibilities: ['Merangkum RAB dan realisasi', 'Memeriksa batas anggaran', 'Menyiapkan laporan keuangan', 'Memvalidasi data pengeluaran'],
    canDo: ['Membaca total dan aturan anggaran dari aplikasi', 'Menganalisis spreadsheet pengeluaran', 'Menyusun workbook dan laporan keuangan', 'Mengusulkan impor transaksi'],
    cannotDo: ['Menulis ke buku besar tanpa persetujuan', 'Menghitung ulang angka secara mandiri', 'Mengubah aturan anggaran'],
    prompts: [
      'Sena, buat laporan anggaran vs realisasi bulan ini.',
      'Sena, periksa pengeluaran yang belum punya bukti.',
      'Sena, validasi spreadsheet pengeluaran yang baru diunggah.',
    ],
  },
  technical: {
    id: 'technical', name: 'Bima', role: 'Teknis', short: 'Membantu backlog, bug, pengujian, dan dokumen teknis.',
    supports: 'Fawwaz (Technical)',
    responsibilities: ['Memecah kebutuhan perangkat lunak', 'Menganalisis masalah teknis', 'Menyiapkan tugas pengembangan', 'Merangkum backlog dan pengujian'],
    canDo: ['Membaca issue, pengujian, dan rilis', 'Membuat tugas teknis', 'Menyusun dokumen kebutuhan', 'Membuat laporan backlog'],
    cannotDo: ['Mengubah data keuangan', 'Memublikasikan konten', 'Mengklaim fitur sudah diuji tanpa hasil uji'],
    prompts: [
      'Bima, rangkum bug terbuka dan buat rencana pengujian.',
      'Bima, susun dokumen kebutuhan dari proposal dan issue yang ada.',
      'Bima, fitur mana yang selesai tetapi belum diuji?',
    ],
  },
};

export const FAQ: { q: string; a: string }[] = [
  { q: 'Apakah AI bisa mengirim WhatsApp atau memublikasikan Instagram sendiri?', a: 'Tidak. Pesan ke kontak luar dan publikasi konten selalu menunggu persetujuan manusia di halaman Persetujuan. Aplikasi juga tidak pernah memalsukan status terkirim.' },
  { q: 'Apakah hasil AI selalu benar?', a: 'Tidak. Status “terverifikasi” berarti file berhasil dibuka dan diperiksa secara teknis, bukan berarti isinya otomatis benar. Selalu periksa angka, kutipan, dan nama sebelum dipakai.' },
  { q: 'Mengapa pekerjaan AI berhenti di status “Menunggu penyedia AI”?', a: 'Semua penyedia AI gratis sedang tidak tersedia. Pekerjaan disimpan dan akan dicoba lagi. Kamu dapat memeriksa atau menambah penyedia di Pengaturan AI.' },
  { q: 'Apa bedanya Raka dan Lumi?', a: 'Raka menangani operasional: mitra, rapat, tindak lanjut, dan konten media sosial. Lumi mengoordinasikan seluruh divisi: progres, risiko, laporan, dan delegasi ke agen lain.' },
  { q: 'Bagaimana cara membuat dokumen, gambar, atau video?', a: 'Dokumen: buka menu Dokumen lalu minta AI menulis. Gambar/video: buka Media Sosial dan jalankan workflow konten Instagram. Semua hasil muncul di halaman Pekerjaan AI dan Semua File.' },
  { q: 'Mengapa gambar atau video tidak muncul?', a: 'Buka halaman pekerjaan AI untuk melihat langkah yang gagal. Sistem tidak menampilkan hasil palsu. Perbaiki penyebabnya (misalnya penyedia gambar), lalu jalankan ulang workflow.' },
  { q: 'Apakah onboarding muncul setiap login?', a: 'Tidak. Onboarding muncul sekali di perangkat ini. Kamu dapat membukanya kembali dari halaman Panduan.' },
  { q: 'Apakah semua anggota bisa melihat semua data?', a: 'Data proyek adalah data bersama tim. Hak mengubah dan menyetujui dibatasi sesuai divisi dan peran; hanya anggota berwenang yang dapat memutuskan persetujuan.' },
  { q: 'Bagaimana cara memberi instruksi yang baik?', a: 'Sebutkan hasil yang diinginkan, untuk siapa, data/sumber yang dipakai, dan batas waktu. Contoh: “Raka, buat caption Instagram tentang kunjungan mitra minggu ini, dari catatan rapat, maksimal 3 paragraf.”' },
  { q: 'Di mana saya bisa melihat status pekerjaan?', a: 'Di halaman Pekerjaan AI. Setiap status dijelaskan dalam bahasa sederhana di halaman itu dan di Panduan.' },
];

export const QUICK_START = [
  { href: '/agents', label: 'Tanya AI', hint: 'Minta bantuan Raka, Lumi, atau agen lain', icon: 'bot' },
  { href: '/documents', label: 'Buat dokumen', hint: 'Laporan, notulen, ringkasan', icon: 'file' },
  { href: '/social#studio', label: 'Buat gambar / video', hint: 'Konten Instagram & Reels', icon: 'image' },
  { href: '/excel', label: 'Analisis data', hint: 'Excel, RAB, rekap pengeluaran', icon: 'sheet' },
  { href: '/social', label: 'Konten Instagram', hint: 'Ide → caption → media → approval', icon: 'megaphone' },
  { href: '/tasks', label: 'Kelola tugas', hint: 'Bagi pekerjaan dan pantau tenggat', icon: 'check' },
  { href: '/files', label: 'Lihat hasil', hint: 'Semua file dan hasil AI', icon: 'folder' },
] as const;

export const WORKFLOW_STEPS = [
  { title: 'Instruksi', text: 'Kamu menulis apa yang dibutuhkan.' },
  { title: 'Pemahaman', text: 'AI membaca instruksi dan data yang diizinkan.' },
  { title: 'Rencana', text: 'Agen menentukan langkah dan tool yang dipakai.' },
  { title: 'Pengerjaan', text: 'Tool menjalankan tugas dan membuat hasil.' },
  { title: 'Verifikasi', text: 'File dibuka ulang dan diperiksa.' },
  { title: 'Persetujuan', text: 'Tindakan berisiko menunggu keputusan manusia.' },
  { title: 'Hasil', text: 'File dan laporan diserahkan kepadamu.' },
] as const;

export const moduleByHref = (href: string) => Object.values(MODULES).find((m) => m.href === href);

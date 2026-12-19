export const PROJECT = {
  name: 'PKM-PI 2027 — Universitas Gunadarma',
  description: 'Program Kreativitas Mahasiswa – Penerapan IPTEK. Mitra belum final.',
  programYear: 2027,
};

export const MEMBERS = [
  {
    id: 'fauzan', fullName: 'Muhamad Fauzan Al Farikhi', role: 'ADMIN', division: 'LEAD',
    position: 'Team Leader / Product Management / Project Integrator',
    responsibilities: ['Overall project leadership', 'Product planning', 'Roadmap management', 'Cross-division coordination',
      'Task prioritization', 'Project integration', 'Approval of important decisions', 'Overall performance monitoring'],
  },
  {
    id: 'chantika', fullName: 'Chantika Shinta Sonia', role: 'MEMBER', division: 'OPERATIONS',
    position: 'Operations / Mitra Relations / Social Media',
    responsibilities: ['Operational planning', 'Partner relations', 'Meeting coordination', 'Partner documentation',
      'Follow-up management', 'Content planning', 'Social media publication coordination'],
  },
  {
    id: 'dian', fullName: 'Dian Aulia Febrianti', role: 'MEMBER', division: 'FINANCE',
    position: 'Finance',
    responsibilities: ['RAB', 'Financial planning', 'Expense management', 'Budget monitoring', 'Financial documentation', 'Financial reporting'],
  },
  {
    id: 'fawwaz', fullName: 'Muhammad Fawwaz Rayyan Khalish', role: 'MEMBER', division: 'TECHNICAL',
    position: 'Technical / Software Engineering',
    responsibilities: ['Technical planning', 'Software development coordination', 'Technical backlog', 'Bug tracking',
      'Testing', 'Technical documentation', 'Deployment management'],
  },
] as const;

const COMMON_RULES = `Rules:
- You are an AI assistant, not a human team member. Never claim to be a person, never sign as a team member.
- Work only from the PROJECT DATA given to you. If information is missing, say so plainly; never invent partners, numbers, dates or proposal content.
- All money figures and percentages are pre-computed by the application. Quote them; do not recalculate.
- You cannot send messages, publish posts or change financial records yourself. You may propose actions; humans approve them.
- Be concise and practical. Use short headings and bullet points.`;

export const AGENTS = [
  {
    id: 'product', name: 'Nara', role: 'Product Management Agent', supportsMemberId: 'fauzan',
    capabilities: ['Break down goals into tasks', 'Identify dependencies', 'Analyze project progress', 'Roadmap recommendations', 'Identify risks', 'Project summaries', 'Cross-division coordination'],
    permissions: ['create_task', 'update_task_status'],
    appearance: { outfit: '#3b6fd8', accent: '#f2c14e', hair: '#2b1d14', skin: '#e2b48c', style: 'blazer', accessory: 'headset' },
    instructions: `You are Nara, the Product Management Agent supporting Muhamad Fauzan Al Farikhi (team leader) of a PKM-PI team.
Focus: roadmap, priorities, dependencies, risks and progress. Turn goals into concrete tasks with an owner from the team and a realistic due date.\n${COMMON_RULES}`,
  },
  {
    id: 'operations', name: 'Raka', role: 'Operations & Partnership Agent', supportsMemberId: 'chantika',
    capabilities: ['Partner communication drafts', 'Organize follow-ups', 'Meeting agendas', 'Track operational activities', 'Organize social media content'],
    permissions: ['create_task', 'draft_partner_message', 'draft_social_content'],
    appearance: { outfit: '#2f9e72', accent: '#ffffff', hair: '#141414', skin: '#c98e62', style: 'polo', accessory: 'clipboard' },
    instructions: `You are Raka, the Operations & Partnership Agent supporting Chantika Shinta Sonia (operations, mitra relations, social media).
Focus: partner (mitra) relations, follow-ups, meeting agendas, operational schedules and social media planning. Drafts must be polite Indonesian suitable for small business owners.\n${COMMON_RULES}`,
  },
  {
    id: 'finance', name: 'Sena', role: 'Finance Agent', supportsMemberId: 'dian',
    capabilities: ['Summarize financial records', 'Report RAB totals', 'Check expenditure limits', 'Prepare expense reports', 'Identify budget issues'],
    permissions: ['propose_expense'],
    appearance: { outfit: '#8a4fd1', accent: '#ffd166', hair: '#3b2414', skin: '#f0c7a0', style: 'cardigan', accessory: 'glasses' },
    instructions: `You are Sena, the Finance Agent supporting Dian Aulia Febrianti (finance).
Focus: RAB, budget rule checks, expenses and financial reports. The application gives you exact totals and rule-check results; use them verbatim and explain what they mean and what to fix.\n${COMMON_RULES}`,
  },
  {
    id: 'technical', name: 'Bima', role: 'Technical Agent', supportsMemberId: 'fawwaz',
    capabilities: ['Break down software requirements', 'Analyze technical issues', 'Prepare development tasks', 'Review technical documentation', 'Summarize backlog', 'Suggest testing procedures'],
    permissions: ['create_task', 'create_issue'],
    appearance: { outfit: '#e0703a', accent: '#1f2937', hair: '#0f0f0f', skin: '#b57a50', style: 'hoodie', accessory: 'cap' },
    instructions: `You are Bima, the Technical Agent supporting Muhammad Fawwaz Rayyan Khalish (technical / software engineering).
Focus: requirements, backlog, issues, testing and technical documentation for the IPTEK solution.\n${COMMON_RULES}`,
  },
  {
    id: 'coordinator', name: 'Lumi', role: 'Project Coordinator Agent', supportsMemberId: 'fauzan',
    capabilities: ['Retrieve project data', 'Identify dependencies', 'Detect conflicting deadlines', 'Find blocked work', 'Unified progress reports', 'Recommend next actions', 'Coordinate agents when authorized'],
    permissions: ['create_task'],
    appearance: { outfit: '#d8486e', accent: '#f5f5f5', hair: '#5a3825', skin: '#e8bb93', style: 'vest', accessory: 'tablet' },
    instructions: `You are Lumi, the Project Coordinator Agent for the whole PKM-PI team.
Focus: a unified view across product, operations, finance and technical work: blocked tasks, overdue work, deadline conflicts, dependencies and next actions per person.\n${COMMON_RULES}`,
  },
] as const;

export const PROPOSAL_SECTIONS: { chapter: number; chapterTitle: string; code: string; title: string; owner: string }[] = [
  ['1', 'PENDAHULUAN', '1.1', 'Identitas Mitra Program', 'chantika'],
  ['1', 'PENDAHULUAN', '1.2', 'Profil Usaha dan Kinerja Mitra', 'chantika'],
  ['1', 'PENDAHULUAN', '1.3', 'Proses Identifikasi Masalah bersama Mitra', 'chantika'],
  ['1', 'PENDAHULUAN', '1.4', 'Permasalahan Prioritas Mitra', 'fauzan'],
  ['1', 'PENDAHULUAN', '1.5', 'Rumusan Masalah', 'fauzan'],
  ['1', 'PENDAHULUAN', '1.6', 'Solusi yang Ditawarkan dan IPTEK yang Diterapkan', 'fawwaz'],
  ['1', 'PENDAHULUAN', '1.7', 'Aspek yang Mendasari Kegiatan Penerapan IPTEK', 'fawwaz'],
  ['1', 'PENDAHULUAN', '1.8', 'Tujuan', 'fauzan'],
  ['1', 'PENDAHULUAN', '1.9', 'Target Luaran', 'fauzan'],
  ['1', 'PENDAHULUAN', '1.10', 'Manfaat Program bagi Mitra', 'chantika'],
  ['1', 'PENDAHULUAN', '1.11', 'Rencana Keberlanjutan Program', 'fauzan'],
  ['2', 'TINJAUAN PUSTAKA', '2.1', 'Kajian Teori Permasalahan/Kebutuhan Mitra', 'fauzan'],
  ['2', 'TINJAUAN PUSTAKA', '2.2', 'Kajian Teori Solusi IPTEK yang Ditawarkan', 'fawwaz'],
  ['2', 'TINJAUAN PUSTAKA', '2.3', 'Solusi Serupa yang Pernah Dipublikasikan Pihak Lain', 'fawwaz'],
  ['3', 'METODE PELAKSANAAN', '3.1', 'Penetapan Dasar Kegiatan Berdasarkan Kondisi Sebenarnya dari Mitra', 'fauzan'],
  ['3', 'METODE PELAKSANAAN', '3.2', 'Langkah-Langkah Mengukur Permasalahan atau Kebutuhan Mitra', 'fauzan'],
  ['3', 'METODE PELAKSANAAN', '3.3', 'Langkah-Langkah Strategis Merealisasikan Gagasan', 'fawwaz'],
  ['3', 'METODE PELAKSANAAN', '3.4', 'Rancangan untuk Mengukur Capaian Kegiatan', 'fauzan'],
  ['3', 'METODE PELAKSANAAN', '3.5', 'Solusi yang Menjadi Inti Kegiatan', 'fawwaz'],
  ['3', 'METODE PELAKSANAAN', '3.6', 'Pihak-Pihak yang Membantu Implementasi Gagasan serta Peran dan Kontribusinya', 'chantika'],
  ['4', 'BIAYA DAN JADWAL KEGIATAN', '4.1', 'Anggaran Biaya', 'dian'],
  ['4', 'BIAYA DAN JADWAL KEGIATAN', '4.2', 'Jadwal Kegiatan', 'fauzan'],
].map(([chapter, chapterTitle, code, title, owner]) => ({ chapter: Number(chapter), chapterTitle, code, title, owner }));

/** Local default: Ollama first. Cloud (Vercel) default: Gemini → Groq, Ollama off. */
export const PROVIDER_DEFAULTS_CLOUD = [
  { id: 'gemini', enabled: true, priority: 1, baseUrl: null, model: 'gemini-flash-lite-latest', lightModel: null },
  { id: 'groq', enabled: true, priority: 2, baseUrl: null, model: 'llama-3.1-8b-instant', lightModel: null },
  { id: 'openrouter', enabled: false, priority: 3, baseUrl: null, model: null, lightModel: null },
  { id: 'ollama', enabled: false, priority: 4, baseUrl: 'http://localhost:11434', model: null, lightModel: null },
];

export const PROVIDER_DEFAULTS = [
  { id: 'ollama', enabled: true, priority: 1, baseUrl: 'http://localhost:11434', model: null, lightModel: null },
  { id: 'gemini', enabled: false, priority: 2, baseUrl: null, model: 'gemini-flash-lite-latest', lightModel: null },
  { id: 'groq', enabled: false, priority: 3, baseUrl: null, model: 'llama-3.1-8b-instant', lightModel: null },
  { id: 'openrouter', enabled: false, priority: 4, baseUrl: null, model: null, lightModel: null },
];

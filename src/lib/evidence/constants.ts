export const EVIDENCE_CATEGORIES: { id: string; label: string; agent: string; division: string }[] = [
  { id: 'partner_profile', label: 'Partner Profile', agent: 'operations', division: 'OPERATIONS' },
  { id: 'partner_interview', label: 'Partner Interview', agent: 'operations', division: 'OPERATIONS' },
  { id: 'partner_problems', label: 'Partner Problems', agent: 'operations', division: 'OPERATIONS' },
  { id: 'business_performance', label: 'Business Performance', agent: 'finance', division: 'FINANCE' },
  { id: 'financial_evidence', label: 'Financial Evidence', agent: 'finance', division: 'FINANCE' },
  { id: 'operational_documentation', label: 'Operational Documentation', agent: 'operations', division: 'OPERATIONS' },
  { id: 'technical_documentation', label: 'Technical Documentation', agent: 'technical', division: 'TECHNICAL' },
  { id: 'research_references', label: 'Research References', agent: 'product', division: 'LEAD' },
  { id: 'meeting_records', label: 'Meeting Records', agent: 'coordinator', division: 'OPERATIONS' },
  { id: 'implementation_evidence', label: 'Implementation Evidence', agent: 'technical', division: 'TECHNICAL' },
  { id: 'outcome_evidence', label: 'Outcome Evidence', agent: 'coordinator', division: 'LEAD' },
  { id: 'miscellaneous', label: 'Miscellaneous', agent: 'coordinator', division: 'LEAD' },
];
export const CATEGORY_IDS = EVIDENCE_CATEGORIES.map((c) => c.id);
export const categoryLabel = (id: string) => EVIDENCE_CATEGORIES.find((c) => c.id === id)?.label ?? id;
export const EVIDENCE_STATUSES = ['uploaded', 'processing', 'extracted', 'awaiting_review', 'verified', 'rejected', 'archived'] as const;
export const evCode = (id: number) => `EV-${String(id).padStart(3, '0')}`;

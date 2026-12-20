import {
  pgTable, serial, text, integer, boolean, timestamp, jsonb, date, index,
} from 'drizzle-orm/pg-core';

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

// ---------------- People & auth ----------------
export const members = pgTable('members', {
  id: text().primaryKey(),                       // slug, e.g. "fauzan"
  fullName: text().notNull(),
  position: text().notNull(),
  division: text().notNull(),                    // LEAD | OPERATIONS | FINANCE | TECHNICAL
  role: text().notNull().default('MEMBER'),      // ADMIN | MEMBER
  email: text().unique(),
  passwordHash: text(),
  active: boolean().notNull().default(false),
  inviteTokenHash: text(),
  inviteExpiresAt: timestamp({ withTimezone: true }),
  responsibilities: jsonb().$type<string[]>().notNull().default([]),
  createdAt: now(),
});

export const sessions = pgTable('sessions', {
  id: text().primaryKey(),                       // sha256 of the cookie token
  memberId: text().notNull().references(() => members.id, { onDelete: 'cascade' }),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: now(),
});

export const appSettings = pgTable('app_settings', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
});

export const project = pgTable('project', {
  id: serial().primaryKey(),
  name: text().notNull(),
  description: text().notNull().default(''),
  programYear: integer().notNull(),
  createdAt: now(),
});

// ---------------- AI agents ----------------
export const agents = pgTable('agents', {
  id: text().primaryKey(),                       // product | operations | finance | technical | coordinator
  name: text().notNull(),
  role: text().notNull(),
  supportsMemberId: text().references(() => members.id),
  status: text().notNull().default('IDLE'),      // IDLE WORKING RESEARCHING MEETING WAITING_APPROVAL BLOCKED COMPLETED
  statusDetail: text().notNull().default(''),
  currentJobId: integer(),
  instructions: text().notNull(),
  capabilities: jsonb().$type<string[]>().notNull().default([]),
  permissions: jsonb().$type<string[]>().notNull().default([]),
  appearance: jsonb().$type<Record<string, string>>().notNull().default({}),
  updatedAt: now(),
});

export const agentJobs = pgTable('agent_jobs', {
  id: serial().primaryKey(),
  agentId: text().notNull().references(() => agents.id),
  requestedBy: text().references(() => members.id),
  kind: text().notNull(),                        // ASK | DELEGATE | RESEARCH | REPORT
  prompt: text().notNull(),
  status: text().notNull().default('QUEUED'),    // QUEUED RUNNING WAITING_PROVIDER WAITING_APPROVAL COMPLETED FAILED CANCELLED
  provider: text(),
  model: text(),
  result: text(),
  error: text(),
  taskId: integer(),
  payload: jsonb(),
  attempts: integer().notNull().default(0),
  createdAt: now(),
  startedAt: timestamp({ withTimezone: true }),
  finishedAt: timestamp({ withTimezone: true }),
}, (t) => [index('agent_jobs_status_idx').on(t.status)]);

export const agentEvents = pgTable('agent_events', {
  id: serial().primaryKey(),
  jobId: integer(),
  agentId: text().notNull(),
  type: text().notNull(),                        // queued started context llm_request llm_response action completed failed waiting_provider status
  message: text().notNull(),
  createdAt: now(),
});

export const approvals = pgTable('approvals', {
  id: serial().primaryKey(),
  agentId: text(),
  jobId: integer(),
  requestedBy: text().notNull(),                 // "agent:finance" or "member:fauzan"
  domain: text().notNull(),                      // project | finance | external | social | destructive
  actionType: text().notNull(),
  payload: jsonb().notNull(),
  summary: text().notNull(),
  status: text().notNull().default('pending'),   // pending approved rejected failed
  decidedBy: text(),
  decidedAt: timestamp({ withTimezone: true }),
  resultNote: text(),
  createdAt: now(),
});

export const notifications = pgTable('notifications', {
  id: serial().primaryKey(),
  memberId: text().notNull(),
  message: text().notNull(),
  link: text(),
  read: boolean().notNull().default(false),
  createdAt: now(),
});

export const activityLogs = pgTable('activity_logs', {
  id: serial().primaryKey(),
  actorType: text().notNull(),                   // member | agent | system
  actorId: text(),
  action: text().notNull(),
  detail: text().notNull().default(''),
  createdAt: now(),
});

// ---------------- Tasks & proposal ----------------
export const tasks = pgTable('tasks', {
  id: serial().primaryKey(),
  title: text().notNull(),
  description: text().notNull().default(''),
  ownerMemberId: text().references(() => members.id),
  assigneeAgentId: text(),
  division: text().notNull().default('LEAD'),
  priority: text().notNull().default('medium'),  // low medium high critical
  status: text().notNull().default('pending'),   // pending in_progress blocked review done
  blocker: text(),
  dueDate: date({ mode: 'string' }),
  sectionId: integer(),
  milestoneId: integer(),
  dependsOn: jsonb().$type<number[]>().notNull().default([]),
  createdBy: text().notNull(),
  createdAt: now(),
  updatedAt: now(),
});

export const proposalSections = pgTable('proposal_sections', {
  id: serial().primaryKey(),
  chapter: integer().notNull(),
  chapterTitle: text().notNull(),
  code: text().notNull().unique(),
  title: text().notNull(),
  order: integer().notNull(),
  ownerMemberId: text().references(() => members.id),
  status: text().notNull().default('not_started'), // not_started drafting review final
  content: text().notNull().default(''),
  notes: text().notNull().default(''),
  updatedBy: text(),
  updatedAt: now(),
});

export const proposalVersions = pgTable('proposal_versions', {
  id: serial().primaryKey(),
  sectionId: integer().notNull().references(() => proposalSections.id, { onDelete: 'cascade' }),
  content: text().notNull(),
  notes: text().notNull().default(''),
  status: text().notNull(),
  editedBy: text(),
  createdAt: now(),
});

// ---------------- Finance ----------------
export const budgetConfig = pgTable('budget_config', {
  key: text().primaryKey(),
  label: text().notNull(),
  kind: text().notNull(),                        // min_amount max_amount min_pct max_pct
  value: integer().notNull(),                    // rupiah or percent
  category: text(),
  note: text().notNull().default(''),
});

export const budgetItems = pgTable('budget_items', {
  id: serial().primaryKey(),
  category: text().notNull(),                    // materials rental_services transport other admin
  name: text().notNull(),
  qty: integer().notNull(),
  unit: text().notNull().default('unit'),
  unitPrice: integer().notNull(),
  source: text().notNull().default('belmawa'),   // belmawa university other
  isSocialAds: boolean().notNull().default(false),
  notes: text().notNull().default(''),
  createdBy: text(),
  createdAt: now(),
});

export const transactions = pgTable('transactions', {
  id: serial().primaryKey(),
  kind: text().notNull(),                        // income | expense
  date: date({ mode: 'string' }).notNull(),
  category: text().notNull(),
  description: text().notNull(),
  amount: integer().notNull(),
  source: text().notNull().default('belmawa'),
  evidencePath: text(),
  createdBy: text(),
  createdAt: now(),
});

// ---------------- Operations, partners, social ----------------
export const partners = pgTable('partners', {
  id: serial().primaryKey(),
  name: text().notNull(),
  ownerName: text().notNull().default(''),
  contact: text().notNull().default(''),
  address: text().notNull().default(''),
  businessProfile: text().notNull().default(''),
  status: text().notNull().default('prospect'),  // prospect contacted meeting_scheduled agreed declined
  notes: text().notNull().default(''),
  nextFollowUp: date({ mode: 'string' }),
  createdBy: text(),
  createdAt: now(),
});

export const partnerInteractions = pgTable('partner_interactions', {
  id: serial().primaryKey(),
  partnerId: integer().notNull().references(() => partners.id, { onDelete: 'cascade' }),
  date: date({ mode: 'string' }).notNull(),
  channel: text().notNull(),
  summary: text().notNull(),
  isDraft: boolean().notNull().default(false),
  by: text(),
  createdAt: now(),
});

export const meetings = pgTable('meetings', {
  id: serial().primaryKey(),
  title: text().notNull(),
  topic: text().notNull().default(''),
  startAt: timestamp({ withTimezone: true }).notNull(),
  endAt: timestamp({ withTimezone: true }).notNull(),
  location: text().notNull().default('Online'),
  agentIds: jsonb().$type<string[]>().notNull().default([]),
  memberIds: jsonb().$type<string[]>().notNull().default([]),
  notes: text().notNull().default(''),
  createdBy: text(),
  createdAt: now(),
});

export const opsActivities = pgTable('ops_activities', {
  id: serial().primaryKey(),
  title: text().notNull(),
  date: date({ mode: 'string' }).notNull(),
  responsibleMemberId: text(),
  status: text().notNull().default('planned'),   // planned done cancelled
  notes: text().notNull().default(''),
  createdAt: now(),
});

export const socialContents = pgTable('social_contents', {
  id: serial().primaryKey(),
  title: text().notNull(),
  platform: text().notNull(),                    // instagram tiktok youtube other
  format: text().notNull().default('post'),      // post reel story carousel video
  caption: text().notNull().default(''),
  status: text().notNull().default('idea'),      // idea draft review approved published
  scheduledAt: date({ mode: 'string' }),
  publishedUrl: text(),
  mediaArtifactId: integer(),                    // 3.0: image attached for official-API publishing (5.0: also an MP4 for Reels)
  mediaArtifactIds: jsonb().$type<number[]>(),   // 5.0: ordered images of a carousel (2-10)
  externalMediaId: text(),                       // id returned by the Instagram API after publishing
  publishedAt: timestamp({ withTimezone: true }),
  approvedBy: text(),
  createdBy: text(),
  createdAt: now(),
});

// ---------------- Technical ----------------
export const techIssues = pgTable('tech_issues', {
  id: serial().primaryKey(),
  title: text().notNull(),
  description: text().notNull().default(''),
  type: text().notNull().default('feature'),     // feature bug chore doc test
  priority: text().notNull().default('medium'),
  status: text().notNull().default('open'),      // open in_progress testing done
  assigneeMemberId: text(),
  testResult: text().notNull().default(''),
  taskId: integer(),
  createdBy: text(),
  createdAt: now(),
  updatedAt: now(),
});

export const techDeployments = pgTable('tech_deployments', {
  id: serial().primaryKey(),
  version: text().notNull(),
  environment: text().notNull(),
  date: date({ mode: 'string' }).notNull(),
  notes: text().notNull().default(''),
  by: text(),
  createdAt: now(),
});

export const documents = pgTable('documents', {
  id: serial().primaryKey(),
  title: text().notNull(),
  division: text().notNull(),
  fileName: text().notNull(),
  storedName: text().notNull(),
  mimeType: text().notNull(),
  size: integer().notNull(),
  uploadedBy: text(),
  createdAt: now(),
});

// ---------------- LLM providers ----------------
export const providerConfigs = pgTable('provider_configs', {
  id: text().primaryKey(),                       // ollama gemini groq openrouter
  enabled: boolean().notNull().default(false),
  priority: integer().notNull(),
  baseUrl: text(),
  model: text(),
  lightModel: text(),
  apiKeyEnc: text(),
  allowlist: jsonb().$type<string[]>().notNull().default([]),
  verifiedFree: jsonb().$type<string[]>().notNull().default([]),
  lastHealthAt: timestamp({ withTimezone: true }),
  lastHealthOk: boolean(),
  lastError: text(),
  rateLimitedUntil: timestamp({ withTimezone: true }),
  lastRequestAt: timestamp({ withTimezone: true }),
  lastRequestOk: boolean(),
  lastRequestNote: text(),
  requestsToday: integer().notNull().default(0),
  countDate: date({ mode: 'string' }),
});

export const providerEvents = pgTable('provider_events', {
  id: serial().primaryKey(),
  providerId: text().notNull(),
  type: text().notNull(),                        // health success error rate_limit fallback rejected
  message: text().notNull(),
  createdAt: now(),
});

export const commandHistory = pgTable('command_history', {
  id: serial().primaryKey(),
  memberId: text().notNull(),
  command: text().notNull(),
  ok: boolean().notNull(),
  createdAt: now(),
});


// ---------------- Project Intelligence ----------------
export const milestones = pgTable('milestones', {
  id: serial().primaryKey(),
  title: text().notNull(),
  description: text().notNull().default(''),
  dueDate: date({ mode: 'string' }).notNull(),
  status: text().notNull().default('planned'),    // planned in_progress done
  createdBy: text(),
  createdAt: now(),
});

export const recommendations = pgTable('recommendations', {
  id: serial().primaryKey(),
  memberId: text().notNull(),                     // who it is for
  title: text().notNull(),
  reason: text().notNull(),
  priority: text().notNull().default('medium'),
  milestoneId: integer(),
  relatedTaskIds: jsonb().$type<number[]>().notNull().default([]),
  dependency: text().notNull().default(''),
  suggestedOwner: text(),
  evidence: jsonb().$type<string[]>().notNull().default([]),   // record references, e.g. "TASK-003", "EV-002", "1.3"
  source: text().notNull().default('rules'),      // rules | ai
  ruleKey: text(),                                // de-duplication key for rule-based items
  status: text().notNull().default('proposed'),   // proposed accepted rejected converted
  taskId: integer(),
  jobId: integer(),
  decidedBy: text(),
  decidedAt: timestamp({ withTimezone: true }),
  createdAt: now(),
}, (t) => [index('recommendations_member_idx').on(t.memberId, t.status)]);

export const briefings = pgTable('briefings', {
  id: serial().primaryKey(),
  memberId: text().notNull(),
  day: date({ mode: 'string' }).notNull(),
  facts: jsonb().notNull(),                       // deterministic snapshot used for the briefing
  aiSummary: text(),
  jobId: integer(),
  createdAt: now(),
});

// ---------------- Evidence Vault ----------------
export const evidence = pgTable('evidence', {
  id: serial().primaryKey(),
  title: text().notNull(),
  category: text().notNull(),
  source: text().notNull().default(''),
  collectedAt: date({ mode: 'string' }),
  responsibleMemberId: text(),
  status: text().notNull().default('uploaded'),   // uploaded processing extracted awaiting_review verified rejected archived
  division: text().notNull().default('LEAD'),
  taskId: integer(),
  notes: text().notNull().default(''),
  content: text().notNull().default(''),          // typed notes / transcript
  documentId: integer(),                          // uploaded file (documents table)
  segments: jsonb().$type<{ ref: string; text: string }[]>().notNull().default([]),
  extraction: jsonb().$type<{ facts: { text: string; refs: string[]; valid: boolean }[]; missing: string[]; summary: string; suggestedSections?: string[]; provider?: string; model?: string } | null>(),
  extractionStatus: text().notNull().default('none'),  // none queued done failed
  extractionJobId: integer(),
  createdBy: text(),
  createdAt: now(),
  updatedAt: now(),
}, (t) => [index('evidence_status_idx').on(t.status)]);

export const evidenceLinks = pgTable('evidence_links', {
  id: serial().primaryKey(),
  evidenceId: integer().notNull().references(() => evidence.id, { onDelete: 'cascade' }),
  sectionId: integer().notNull().references(() => proposalSections.id, { onDelete: 'cascade' }),
  linkedBy: text(),
  createdAt: now(),
}, (t) => [index('evidence_links_section_idx').on(t.sectionId)]);

export const evidenceEvents = pgTable('evidence_events', {
  id: serial().primaryKey(),
  evidenceId: integer().notNull().references(() => evidence.id, { onDelete: 'cascade' }),
  actor: text().notNull(),
  action: text().notNull(),
  fromStatus: text(),
  toStatus: text(),
  note: text().notNull().default(''),
  createdAt: now(),
});

// ---------------- 3.0 · Autonomous execution ----------------
export const executions = pgTable('executions', {
  id: serial().primaryKey(),
  agentId: text().notNull().references(() => agents.id),
  requestedBy: text().references(() => members.id),
  parentId: integer(),                              // set when delegated by another execution
  workflowId: text(),                               // predefined division workflow, if started from one
  channel: text().notNull().default('app'),         // app | telegram | whatsapp | instagram | command
  channelRef: text(),                               // e.g. telegram chat id to reply to
  instruction: text().notNull(),
  status: text().notNull().default('QUEUED'),       // QUEUED PLANNING EXECUTING WAITING_APPROVAL WAITING_INPUT BLOCKED VERIFYING COMPLETED FAILED CANCELLED
  plan: jsonb().$type<{ goal: string; source: 'ai' | 'playbook' | 'workflow'; steps: { id: string; tool: string; input: any; why: string }[] } | null>(),
  cursor: integer().notNull().default(0),
  memory: jsonb().$type<Record<string, any>>().notNull().default({}),
  waitingFor: text(),
  error: text(),
  finalReport: text(),
  verification: jsonb(),
  attempts: integer().notNull().default(0),
  lockedUntil: timestamp({ withTimezone: true }),
  createdAt: now(),
  startedAt: timestamp({ withTimezone: true }),
  finishedAt: timestamp({ withTimezone: true }),
  updatedAt: now(),
}, (t) => [index('executions_status_idx').on(t.status), index('executions_parent_idx').on(t.parentId)]);

export const executionSteps = pgTable('execution_steps', {
  id: serial().primaryKey(),
  executionId: integer().notNull().references(() => executions.id),
  idx: integer().notNull(),
  stepKey: text().notNull(),                         // s1, s2 … from the plan
  tool: text().notNull(),
  input: jsonb().notNull(),
  status: text().notNull().default('pending'),       // pending running done failed skipped waiting_approval waiting_child
  output: jsonb(),
  summary: text(),
  error: text(),
  idempotencyKey: text().notNull().unique(),
  approvalId: integer(),
  childExecutionId: integer(),
  attempts: integer().notNull().default(0),
  errorClass: text(),                                // transient provider input permission validation timeout internal
  startedAt: timestamp({ withTimezone: true }),
  finishedAt: timestamp({ withTimezone: true }),
}, (t) => [index('execution_steps_exec_idx').on(t.executionId)]);

/** Files in the shared workspace: uploaded workbooks/documents and agent deliverables (each modification is a new version). */
export const artifacts = pgTable('artifacts', {
  id: serial().primaryKey(),
  title: text().notNull(),
  kind: text().notNull(),                            // xlsx csv docx pdf md txt pptx image zip
  source: text().notNull(),                          // upload | generated | telegram | onedrive
  fileName: text().notNull(),
  storedName: text().notNull(),
  mimeType: text().notNull(),
  size: integer().notNull(),
  version: integer().notNull().default(1),
  parentId: integer(),                               // previous version
  executionId: integer(),
  agentId: text(),
  createdBy: text(),
  verified: boolean().notNull().default(false),
  verification: jsonb(),
  meta: jsonb().$type<Record<string, any>>().notNull().default({}),
  createdAt: now(),
}, (t) => [index('artifacts_exec_idx').on(t.executionId)]);

// ---------------- 3.0 · Knowledge base ----------------
export const knowledgeDocs = pgTable('knowledge_docs', {
  id: serial().primaryKey(),
  title: text().notNull(),
  collection: text().notNull().default('guideline'), // guideline | internal | working
  versionLabel: text().notNull().default(''),
  artifactId: integer().notNull(),
  status: text().notNull().default('uploaded'),      // uploaded processing ready needs_review failed
  active: boolean().notNull().default(false),
  pageCount: integer().notNull().default(0),
  headings: jsonb().$type<{ title: string; page: number; printed: string | null }[]>().notNull().default([]),
  rules: jsonb().$type<{ id: string; text: string; page: number; printed: string | null; section: string; kind: string }[]>().notNull().default([]),
  issues: jsonb().$type<{ page: number | null; issue: string }[]>().notNull().default([]),
  diff: jsonb(),
  progress: jsonb().$type<{ done: number; total: number; stage: string }>().notNull().default({ done: 0, total: 0, stage: '' }),
  ocr: jsonb().$type<Record<string, { text: string; confidence: number; ms: number }>>().notNull().default({}),
  lockedUntil: timestamp({ withTimezone: true }),
  uploadedBy: text(),
  createdAt: now(),
  processedAt: timestamp({ withTimezone: true }),
});

export const knowledgeChunks = pgTable('knowledge_chunks', {
  id: serial().primaryKey(),
  docId: integer().notNull().references(() => knowledgeDocs.id),
  page: integer().notNull(),                         // 1-based page in the file
  printed: text(),                                   // page number printed on the page, if any
  section: text().notNull().default(''),
  kind: text().notNull().default('text'),            // text | table
  text: text().notNull(),
}, (t) => [index('knowledge_chunks_doc_idx').on(t.docId)]);

// ---------------- 3.0 · Integrations & omnichannel ----------------
export const integrations = pgTable('integrations', {
  id: text().primaryKey(),                           // telegram | instagram | whatsapp | msgraph
  configEnc: text(),                                 // AES-GCM JSON with secrets
  publicConfig: jsonb().$type<Record<string, any>>().notNull().default({}),
  status: text().notNull().default('not_connected'), // not_connected configuration_required connected permission_incomplete token_expired error
  statusDetail: text().notNull().default(''),
  lastCheckAt: timestamp({ withTimezone: true }),
  updatedBy: text(),
  updatedAt: now(),
});

export const channelLinks = pgTable('channel_links', {
  id: serial().primaryKey(),
  memberId: text().notNull().references(() => members.id),
  channel: text().notNull(),                         // telegram | whatsapp
  externalId: text(),                                // chat id / phone (E.164)
  linkCodeHash: text(),
  linkExpiresAt: timestamp({ withTimezone: true }),
  verifiedAt: timestamp({ withTimezone: true }),
  optedOut: boolean().notNull().default(false),
  createdAt: now(),
}, (t) => [index('channel_links_ext_idx').on(t.channel, t.externalId)]);

export const conversations = pgTable('conversations', {
  id: serial().primaryKey(),
  channel: text().notNull(),                         // telegram | whatsapp | instagram | app
  externalThreadId: text().notNull(),
  contactName: text().notNull().default(''),
  contactExternalId: text().notNull().default(''),
  memberId: text(),                                  // set when the contact is a linked team member
  assignedAgent: text(),
  ownerMemberId: text(),
  topic: text().notNull().default(''),
  status: text().notNull().default('open'),          // open waiting_reply closed
  lastInboundAt: timestamp({ withTimezone: true }),
  lastMessageAt: timestamp({ withTimezone: true }),
  createdAt: now(),
}, (t) => [index('conversations_thread_idx').on(t.channel, t.externalThreadId)]);

export const messages = pgTable('messages', {
  id: serial().primaryKey(),
  conversationId: integer().notNull().references(() => conversations.id),
  direction: text().notNull(),                       // in | out
  body: text().notNull().default(''),
  attachments: jsonb().$type<{ artifactId?: number; name: string; kind: string }[]>().notNull().default([]),
  status: text().notNull(),                          // received draft pending_approval sending sent delivered read failed
  externalId: text(),
  idempotencyKey: text().unique(),
  approvalId: integer(),
  executionId: integer(),
  author: text(),                                    // member:x | agent:y | contact
  error: text(),
  createdAt: now(),
}, (t) => [index('messages_conv_idx').on(t.conversationId)]);

// ---------------------------------------------------------------- 4.2 quick capture (information typed by members → records)
export const captures = pgTable('captures', {
  id: serial().primaryKey(),
  memberId: text().notNull(),
  source: text().notNull(),                       // telegram | whatsapp | app | command
  text: text().notNull(),                         // original message as written by the member
  sourceRef: text(),                              // e.g. telegram:<chatId>:<messageId> (traceable source)
  idempotencyKey: text().unique(),                // prevents the same external message/update from being captured twice
  status: text().notNull().default('pending'),    // pending | applied | needs_approval | request | chat | ignored | undone | failed
  intent: text(),
  extracted: jsonb().$type<any>(),
  applied: jsonb().$type<{ table: string; id: number; created: boolean; prev?: any; label: string }[]>().notNull().default([]),
  reply: text(),
  error: text(),
  attempts: integer().notNull().default(0),
  createdAt: now(),
  processedAt: timestamp({ withTimezone: true }),
}, (t) => [index('captures_member_idx').on(t.memberId, t.createdAt), index('captures_status_idx').on(t.status), index('captures_source_ref_idx').on(t.source, t.sourceRef)]);

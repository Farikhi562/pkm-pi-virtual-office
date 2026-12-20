CREATE TABLE "artifacts" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"fileName" text NOT NULL,
	"storedName" text NOT NULL,
	"mimeType" text NOT NULL,
	"size" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"parentId" integer,
	"executionId" integer,
	"agentId" text,
	"createdBy" text,
	"verified" boolean DEFAULT false NOT NULL,
	"verification" jsonb,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"memberId" text NOT NULL,
	"channel" text NOT NULL,
	"externalId" text,
	"linkCodeHash" text,
	"linkExpiresAt" timestamp with time zone,
	"verifiedAt" timestamp with time zone,
	"optedOut" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" serial PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	"externalThreadId" text NOT NULL,
	"contactName" text DEFAULT '' NOT NULL,
	"contactExternalId" text DEFAULT '' NOT NULL,
	"memberId" text,
	"assignedAgent" text,
	"ownerMemberId" text,
	"topic" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"lastInboundAt" timestamp with time zone,
	"lastMessageAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "execution_steps" (
	"id" serial PRIMARY KEY NOT NULL,
	"executionId" integer NOT NULL,
	"idx" integer NOT NULL,
	"stepKey" text NOT NULL,
	"tool" text NOT NULL,
	"input" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"output" jsonb,
	"summary" text,
	"error" text,
	"idempotencyKey" text NOT NULL,
	"approvalId" integer,
	"childExecutionId" integer,
	"startedAt" timestamp with time zone,
	"finishedAt" timestamp with time zone,
	CONSTRAINT "execution_steps_idempotencyKey_unique" UNIQUE("idempotencyKey")
);
--> statement-breakpoint
CREATE TABLE "executions" (
	"id" serial PRIMARY KEY NOT NULL,
	"agentId" text NOT NULL,
	"requestedBy" text,
	"parentId" integer,
	"channel" text DEFAULT 'app' NOT NULL,
	"channelRef" text,
	"instruction" text NOT NULL,
	"status" text DEFAULT 'QUEUED' NOT NULL,
	"plan" jsonb,
	"cursor" integer DEFAULT 0 NOT NULL,
	"memory" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"waitingFor" text,
	"error" text,
	"finalReport" text,
	"verification" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lockedUntil" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"startedAt" timestamp with time zone,
	"finishedAt" timestamp with time zone,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integrations" (
	"id" text PRIMARY KEY NOT NULL,
	"configEnc" text,
	"publicConfig" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'not_connected' NOT NULL,
	"statusDetail" text DEFAULT '' NOT NULL,
	"lastCheckAt" timestamp with time zone,
	"updatedBy" text,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_chunks" (
	"id" serial PRIMARY KEY NOT NULL,
	"docId" integer NOT NULL,
	"page" integer NOT NULL,
	"printed" text,
	"section" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'text' NOT NULL,
	"text" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_docs" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"collection" text DEFAULT 'guideline' NOT NULL,
	"versionLabel" text DEFAULT '' NOT NULL,
	"artifactId" integer NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"pageCount" integer DEFAULT 0 NOT NULL,
	"headings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"diff" jsonb,
	"uploadedBy" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"processedAt" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"conversationId" integer NOT NULL,
	"direction" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text NOT NULL,
	"externalId" text,
	"idempotencyKey" text,
	"approvalId" integer,
	"executionId" integer,
	"author" text,
	"error" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_idempotencyKey_unique" UNIQUE("idempotencyKey")
);
--> statement-breakpoint
ALTER TABLE "social_contents" ADD COLUMN "mediaArtifactId" integer;--> statement-breakpoint
ALTER TABLE "social_contents" ADD COLUMN "externalMediaId" text;--> statement-breakpoint
ALTER TABLE "social_contents" ADD COLUMN "publishedAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "channel_links" ADD CONSTRAINT "channel_links_memberId_members_id_fk" FOREIGN KEY ("memberId") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execution_steps" ADD CONSTRAINT "execution_steps_executionId_executions_id_fk" FOREIGN KEY ("executionId") REFERENCES "public"."executions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "executions" ADD CONSTRAINT "executions_agentId_agents_id_fk" FOREIGN KEY ("agentId") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "executions" ADD CONSTRAINT "executions_requestedBy_members_id_fk" FOREIGN KEY ("requestedBy") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_docId_knowledge_docs_id_fk" FOREIGN KEY ("docId") REFERENCES "public"."knowledge_docs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversationId_conversations_id_fk" FOREIGN KEY ("conversationId") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artifacts_exec_idx" ON "artifacts" USING btree ("executionId");--> statement-breakpoint
CREATE INDEX "channel_links_ext_idx" ON "channel_links" USING btree ("channel","externalId");--> statement-breakpoint
CREATE INDEX "conversations_thread_idx" ON "conversations" USING btree ("channel","externalThreadId");--> statement-breakpoint
CREATE INDEX "execution_steps_exec_idx" ON "execution_steps" USING btree ("executionId");--> statement-breakpoint
CREATE INDEX "executions_status_idx" ON "executions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "executions_parent_idx" ON "executions" USING btree ("parentId");--> statement-breakpoint
CREATE INDEX "knowledge_chunks_doc_idx" ON "knowledge_chunks" USING btree ("docId");--> statement-breakpoint
CREATE INDEX "messages_conv_idx" ON "messages" USING btree ("conversationId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_chunks_fts_idx" ON "knowledge_chunks" USING gin (to_tsvector('simple', "text" || ' ' || "section"));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "messages_external_idx" ON "messages" ("externalId") WHERE "externalId" IS NOT NULL;

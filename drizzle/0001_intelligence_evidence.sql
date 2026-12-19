CREATE TABLE "briefings" (
	"id" serial PRIMARY KEY NOT NULL,
	"memberId" text NOT NULL,
	"day" date NOT NULL,
	"facts" jsonb NOT NULL,
	"aiSummary" text,
	"jobId" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"category" text NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"collectedAt" date,
	"responsibleMemberId" text,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"division" text DEFAULT 'LEAD' NOT NULL,
	"taskId" integer,
	"notes" text DEFAULT '' NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"documentId" integer,
	"segments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extraction" jsonb,
	"extractionStatus" text DEFAULT 'none' NOT NULL,
	"extractionJobId" integer,
	"createdBy" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evidence_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"evidenceId" integer NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"fromStatus" text,
	"toStatus" text,
	"note" text DEFAULT '' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evidence_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"evidenceId" integer NOT NULL,
	"sectionId" integer NOT NULL,
	"linkedBy" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "milestones" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"dueDate" date NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"createdBy" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recommendations" (
	"id" serial PRIMARY KEY NOT NULL,
	"memberId" text NOT NULL,
	"title" text NOT NULL,
	"reason" text NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"milestoneId" integer,
	"relatedTaskIds" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dependency" text DEFAULT '' NOT NULL,
	"suggestedOwner" text,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" text DEFAULT 'rules' NOT NULL,
	"ruleKey" text,
	"status" text DEFAULT 'proposed' NOT NULL,
	"taskId" integer,
	"jobId" integer,
	"decidedBy" text,
	"decidedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_jobs" ADD COLUMN "payload" jsonb;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "milestoneId" integer;--> statement-breakpoint
ALTER TABLE "evidence_events" ADD CONSTRAINT "evidence_events_evidenceId_evidence_id_fk" FOREIGN KEY ("evidenceId") REFERENCES "public"."evidence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_links" ADD CONSTRAINT "evidence_links_evidenceId_evidence_id_fk" FOREIGN KEY ("evidenceId") REFERENCES "public"."evidence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_links" ADD CONSTRAINT "evidence_links_sectionId_proposal_sections_id_fk" FOREIGN KEY ("sectionId") REFERENCES "public"."proposal_sections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "evidence_status_idx" ON "evidence" USING btree ("status");--> statement-breakpoint
CREATE INDEX "evidence_links_section_idx" ON "evidence_links" USING btree ("sectionId");--> statement-breakpoint
CREATE INDEX "recommendations_member_idx" ON "recommendations" USING btree ("memberId","status");
ALTER TABLE "execution_steps" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "execution_steps" ADD COLUMN "errorClass" text;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "workflowId" text;--> statement-breakpoint
ALTER TABLE "knowledge_docs" ADD COLUMN "progress" jsonb DEFAULT '{"done":0,"total":0,"stage":""}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_docs" ADD COLUMN "ocr" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_docs" ADD COLUMN "lockedUntil" timestamp with time zone;
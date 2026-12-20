CREATE TABLE "captures" (
	"id" serial PRIMARY KEY NOT NULL,
	"memberId" text NOT NULL,
	"source" text NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"intent" text,
	"extracted" jsonb,
	"applied" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reply" text,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"processedAt" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "captures_member_idx" ON "captures" USING btree ("memberId","createdAt");--> statement-breakpoint
CREATE INDEX "captures_status_idx" ON "captures" USING btree ("status");
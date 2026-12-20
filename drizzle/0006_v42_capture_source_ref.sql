ALTER TABLE "captures" ADD COLUMN "sourceRef" text;--> statement-breakpoint
ALTER TABLE "captures" ADD COLUMN "idempotencyKey" text;--> statement-breakpoint
ALTER TABLE "captures" ADD CONSTRAINT "captures_idempotencyKey_unique" UNIQUE("idempotencyKey");--> statement-breakpoint
CREATE INDEX "captures_source_ref_idx" ON "captures" USING btree ("source","sourceRef");

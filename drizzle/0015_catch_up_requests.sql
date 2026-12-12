ALTER TABLE "catch_ups" ADD COLUMN "reading_reason" text;--> statement-breakpoint
ALTER TABLE "catch_ups" ADD COLUMN "request_reason" text;--> statement-breakpoint
ALTER TABLE "catch_ups" ADD COLUMN "requested_at" timestamp with time zone;
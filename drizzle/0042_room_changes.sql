ALTER TABLE "portal_rooms" ADD COLUMN "changes_read_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catch_ups" ADD COLUMN "reconciled_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "catch_ups" SET "reconciled_at" = "cursor";--> statement-breakpoint
ALTER TABLE "catch_ups" ADD COLUMN "rooms_to_read" text[] DEFAULT '{}'::text[] NOT NULL;
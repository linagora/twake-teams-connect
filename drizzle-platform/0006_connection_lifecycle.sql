ALTER TABLE "platform"."connections" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."connections" ADD COLUMN "author_kind" text DEFAULT 'command-line' NOT NULL;--> statement-breakpoint
ALTER TABLE "platform"."connections" ADD COLUMN "author_subject" text;--> statement-breakpoint
ALTER TABLE "platform"."connections" ADD COLUMN "author_email" text;--> statement-breakpoint
ALTER TABLE "platform"."connections" ADD COLUMN "failure" text;--> statement-breakpoint
ALTER TABLE "platform"."connections" ADD COLUMN "failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."connections" ADD CONSTRAINT "connections_person_has_subject_and_email" CHECK ("platform"."connections"."author_kind" <> 'person' or ("platform"."connections"."author_subject" is not null and "platform"."connections"."author_email" is not null));
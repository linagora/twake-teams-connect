CREATE TABLE "catch_ups" (
	"link_id" uuid PRIMARY KEY NOT NULL,
	"cursor" timestamp with time zone DEFAULT now() NOT NULL,
	"reading_until" timestamp with time zone,
	"chats_to_read" text[] DEFAULT '{}'::text[] NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"teams_failed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "inbox" ALTER COLUMN "subscription_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "catch_ups" ADD CONSTRAINT "catch_ups_link_id_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "catch_ups" ("link_id") SELECT "id" FROM "links";
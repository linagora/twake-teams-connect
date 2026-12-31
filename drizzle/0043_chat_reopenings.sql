CREATE TABLE "chat_reopenings" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL,
	"matrix_user_id" text NOT NULL,
	"room_id" text NOT NULL,
	"link_id" uuid NOT NULL,
	"teams_user_id" text NOT NULL,
	"old_room_id" text NOT NULL,
	"new_words_event_id" text,
	"old_words_event_id" text,
	"new_room_id" text,
	"message_event_id" text,
	"message_written_at" timestamp with time zone,
	"outcome" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reopen_offers" (
	"room_id" text PRIMARY KEY NOT NULL,
	"matrix_user_id" text NOT NULL,
	"rooms" text[] NOT NULL,
	"new_words_event_id" text,
	"old_words_event_id" text,
	"offered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "portal_rooms" ADD COLUMN "teams_tenant_id" text;--> statement-breakpoint
ALTER TABLE "chat_reopenings" ADD CONSTRAINT "chat_reopenings_link_id_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_reopenings_request" ON "chat_reopenings" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "chat_reopenings_person" ON "chat_reopenings" USING btree ("matrix_user_id");
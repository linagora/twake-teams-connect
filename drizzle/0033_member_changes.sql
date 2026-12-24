CREATE TABLE "member_changes" (
	"event_id" text PRIMARY KEY NOT NULL,
	"position" bigserial NOT NULL,
	"kind" text NOT NULL,
	"room_id" text NOT NULL,
	"teams_chat_id" text NOT NULL,
	"matrix_user_id" text NOT NULL,
	"target" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "member_changes" ADD CONSTRAINT "member_changes_teams_chat_id_portal_rooms_teams_chat_id_fk" FOREIGN KEY ("teams_chat_id") REFERENCES "public"."portal_rooms"("teams_chat_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_changes_chats" ON "member_changes" USING btree ("teams_chat_id","position");
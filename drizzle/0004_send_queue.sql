CREATE TABLE "send_queue" (
	"event_id" text PRIMARY KEY NOT NULL,
	"position" bigserial NOT NULL,
	"room_id" text NOT NULL,
	"teams_chat_id" text NOT NULL,
	"sender" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message_mappings" ADD COLUMN "direction" text DEFAULT 'teams_to_matrix' NOT NULL;--> statement-breakpoint
ALTER TABLE "send_queue" ADD CONSTRAINT "send_queue_teams_chat_id_portal_rooms_teams_chat_id_fk" FOREIGN KEY ("teams_chat_id") REFERENCES "public"."portal_rooms"("teams_chat_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "send_queue_pending_chats" ON "send_queue" USING btree ("teams_chat_id","position") WHERE state = 'pending';
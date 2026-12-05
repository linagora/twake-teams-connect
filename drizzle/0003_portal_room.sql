CREATE TABLE "message_mappings" (
	"teams_chat_id" text NOT NULL,
	"teams_message_id" text NOT NULL,
	"event_id" text NOT NULL,
	"relayed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_mappings_teams_chat_id_teams_message_id_pk" PRIMARY KEY("teams_chat_id","teams_message_id"),
	CONSTRAINT "message_mappings_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "portal_rooms" (
	"teams_chat_id" text PRIMARY KEY NOT NULL,
	"room_id" text NOT NULL,
	"chat_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portal_rooms_room_id_unique" UNIQUE("room_id")
);
--> statement-breakpoint
ALTER TABLE "inbox" ADD COLUMN "chat_id" text;--> statement-breakpoint
ALTER TABLE "inbox" ADD COLUMN "message_id" text;--> statement-breakpoint
ALTER TABLE "inbox" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "inbox" SET "chat_id" = substring("resource" from 'chats\(''([^'']+)''\)/messages\(''[^'']+''\)'), "message_id" = substring("resource" from 'chats\(''[^'']+''\)/messages\(''([^'']+)''\)') WHERE "kind" = 'notification';--> statement-breakpoint
ALTER TABLE "message_mappings" ADD CONSTRAINT "message_mappings_teams_chat_id_portal_rooms_teams_chat_id_fk" FOREIGN KEY ("teams_chat_id") REFERENCES "public"."portal_rooms"("teams_chat_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_pending_chats" ON "inbox" USING btree ("chat_id","id") WHERE state = 'pending';
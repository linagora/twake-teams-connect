CREATE TABLE "sent_reactions" (
	"event_id" text PRIMARY KEY NOT NULL,
	"relates_to" text NOT NULL,
	"teams_chat_id" text NOT NULL,
	"teams_message_id" text NOT NULL,
	"link_id" uuid NOT NULL,
	"reaction_type" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "send_queue" ADD COLUMN "kind" text DEFAULT 'message' NOT NULL;--> statement-breakpoint
ALTER TABLE "send_queue" ADD COLUMN "annotated_event_id" text;--> statement-breakpoint
ALTER TABLE "sent_reactions" ADD CONSTRAINT "sent_reactions_teams_chat_id_portal_rooms_teams_chat_id_fk" FOREIGN KEY ("teams_chat_id") REFERENCES "public"."portal_rooms"("teams_chat_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sent_reactions" ADD CONSTRAINT "sent_reactions_link_id_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."links"("id") ON DELETE cascade ON UPDATE no action;
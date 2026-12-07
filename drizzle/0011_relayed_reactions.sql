CREATE TABLE "relayed_reactions" (
	"teams_chat_id" text NOT NULL,
	"teams_message_id" text NOT NULL,
	"teams_user_id" text NOT NULL,
	"reaction_key" text NOT NULL,
	"event_id" text NOT NULL,
	"relayed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "relayed_reactions_teams_chat_id_teams_message_id_teams_user_id_reaction_key_pk" PRIMARY KEY("teams_chat_id","teams_message_id","teams_user_id","reaction_key")
);
--> statement-breakpoint
ALTER TABLE "relayed_reactions" ADD CONSTRAINT "relayed_reactions_teams_chat_id_portal_rooms_teams_chat_id_fk" FOREIGN KEY ("teams_chat_id") REFERENCES "public"."portal_rooms"("teams_chat_id") ON DELETE cascade ON UPDATE no action;
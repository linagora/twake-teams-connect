CREATE TABLE "relayed_images" (
	"teams_chat_id" text NOT NULL,
	"teams_message_id" text NOT NULL,
	"image_key" text NOT NULL,
	"event_id" text,
	"handled_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "relayed_images_teams_chat_id_teams_message_id_image_key_pk" PRIMARY KEY("teams_chat_id","teams_message_id","image_key")
);
--> statement-breakpoint
ALTER TABLE "relayed_images" ADD CONSTRAINT "relayed_images_teams_chat_id_portal_rooms_teams_chat_id_fk" FOREIGN KEY ("teams_chat_id") REFERENCES "public"."portal_rooms"("teams_chat_id") ON DELETE cascade ON UPDATE no action;
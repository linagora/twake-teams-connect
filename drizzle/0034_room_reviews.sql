CREATE TABLE "room_reviews" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"teams_chat_id" text NOT NULL,
	"matrix_user_id" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "room_reviews" ADD CONSTRAINT "room_reviews_teams_chat_id_portal_rooms_teams_chat_id_fk" FOREIGN KEY ("teams_chat_id") REFERENCES "public"."portal_rooms"("teams_chat_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_reviews_due" ON "room_reviews" USING btree ("next_attempt_at","id");
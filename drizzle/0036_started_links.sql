ALTER TABLE "room_reviews" DROP CONSTRAINT "room_reviews_teams_chat_id_portal_rooms_teams_chat_id_fk";
--> statement-breakpoint
ALTER TABLE "portal_rooms" ADD COLUMN "handed_to_bot_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "room_reviews" ADD COLUMN "teams_user_id" text;
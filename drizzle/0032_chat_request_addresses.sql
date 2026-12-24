ALTER TABLE "chat_requests" ADD COLUMN "emails" text[];--> statement-breakpoint
UPDATE "chat_requests" SET "emails" = ARRAY["email"];--> statement-breakpoint
ALTER TABLE "chat_requests" ALTER COLUMN "emails" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_requests" DROP COLUMN "email";--> statement-breakpoint
ALTER TABLE "chat_requests" ADD COLUMN "teams_chat_id" text;
CREATE TABLE "notification_service"."activity_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"teams_user_id" uuid NOT NULL,
	"event_id" text NOT NULL,
	"pairing_id" uuid NOT NULL,
	"room_id" text,
	"sender_name" text,
	"pushed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" text,
	CONSTRAINT "activity_notifications_teams_user_event" UNIQUE("teams_user_id","event_id"),
	CONSTRAINT "activity_notifications_details_until_outcome" CHECK ((outcome is null) = (room_id is not null and sender_name is not null))
);
--> statement-breakpoint
CREATE INDEX "activity_notifications_due" ON "notification_service"."activity_notifications" USING btree ("pushed_at") WHERE outcome is null;
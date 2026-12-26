CREATE TABLE "notification_service"."tenants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"server_name" text NOT NULL,
	"homeserver_url" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notification_service"."activity_notifications" DROP CONSTRAINT "activity_notifications_teams_user_event";--> statement-breakpoint
ALTER TABLE "notification_service"."activity_notifications" ADD COLUMN "tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_service"."pairings" ADD COLUMN "tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_service"."activity_notifications" ADD CONSTRAINT "activity_notifications_tenant_user_event" UNIQUE("tenant_id","teams_user_id","event_id");
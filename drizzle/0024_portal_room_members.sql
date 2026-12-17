ALTER TABLE "portal_rooms" ADD COLUMN "internal_user_id" text;--> statement-breakpoint
ALTER TABLE "portal_rooms" ADD COLUMN "account_kind" text;--> statement-breakpoint
ALTER TABLE "portal_rooms" ADD COLUMN "account_tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "portal_rooms" ADD COLUMN "teams_user_id" text;--> statement-breakpoint
ALTER TABLE "portal_rooms" ADD COLUMN "pointed_room_id" text;--> statement-breakpoint
CREATE INDEX "portal_rooms_one_on_one_members" ON "portal_rooms" USING btree ("internal_user_id","teams_user_id");
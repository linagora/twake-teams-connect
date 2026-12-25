ALTER TABLE "platform"."tenant_setups" ADD COLUMN "connection_id" uuid;--> statement-breakpoint
ALTER TABLE "platform"."tenant_setups" ADD COLUMN "page_hash" text;--> statement-breakpoint
ALTER TABLE "platform"."tenant_setups" ADD COLUMN "browser_cookie" text;--> statement-breakpoint
ALTER TABLE "platform"."tenant_setups" ADD COLUMN "browser_hash" text;--> statement-breakpoint
ALTER TABLE "platform"."tenant_setups" ADD COLUMN "progress" jsonb;--> statement-breakpoint
ALTER TABLE "platform"."tenant_setups" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."tenant_setups" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."tenant_setups" ADD CONSTRAINT "tenant_setups_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "platform"."connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_setups_page_hash" ON "platform"."tenant_setups" USING btree ("page_hash");
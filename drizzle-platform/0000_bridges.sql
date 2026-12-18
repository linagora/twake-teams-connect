CREATE SCHEMA "platform";
--> statement-breakpoint
CREATE TABLE "platform"."bridges" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"server_name" text NOT NULL,
	"homeserver_url" text NOT NULL,
	"twake_chat_url" text NOT NULL,
	"tenants" jsonb NOT NULL,
	"allowlist" jsonb NOT NULL,
	"secrets" text NOT NULL,
	"secrets_key_id" text NOT NULL,
	"state" text DEFAULT 'creating' NOT NULL,
	"failed_step" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "bridges_one_per_organization" ON "platform"."bridges" USING btree ("organization_id") WHERE state <> 'deleted';
CREATE TABLE "links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"matrix_user_id" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"teams_user_id" text NOT NULL,
	"refresh_token" text NOT NULL,
	"key_id" text NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "links_one_per_tenant" UNIQUE("matrix_user_id","tenant_id"),
	CONSTRAINT "links_one_per_teams_account" UNIQUE("tenant_id","teams_user_id")
);
--> statement-breakpoint
CREATE TABLE "pending_sign_ins" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"matrix_user_id" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"room_id" text NOT NULL,
	"code_verifier" text NOT NULL,
	"key_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sign_in_urls" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"matrix_user_id" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"room_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "pending_sign_ins_expiry" ON "pending_sign_ins" USING btree ("expires_at");
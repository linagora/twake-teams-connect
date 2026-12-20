CREATE TABLE "platform"."connection_attempts" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"connection_id" uuid NOT NULL,
	"step" text NOT NULL,
	"tenant_id" uuid,
	"code_verifier" text,
	"key_id" text,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform"."connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bridge_id" text NOT NULL,
	"role" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"tenant_id" uuid
);
--> statement-breakpoint
ALTER TABLE "platform"."connection_attempts" ADD CONSTRAINT "connection_attempts_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "platform"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."connections" ADD CONSTRAINT "connections_bridge_id_bridges_id_fk" FOREIGN KEY ("bridge_id") REFERENCES "platform"."bridges"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "connections_token_hash" ON "platform"."connections" USING btree ("token_hash");
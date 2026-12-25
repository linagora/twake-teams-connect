CREATE TABLE "platform"."tenant_accounts" (
	"bridge_id" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"account_id" text NOT NULL,
	"matrix_user_id" text NOT NULL,
	"address" text NOT NULL,
	"created_by_setup" boolean NOT NULL,
	"assigned_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_accounts_bridge_id_tenant_id_account_id_pk" PRIMARY KEY("bridge_id","tenant_id","account_id")
);
--> statement-breakpoint
ALTER TABLE "platform"."tenant_accounts" ADD CONSTRAINT "tenant_accounts_bridge_id_bridges_id_fk" FOREIGN KEY ("bridge_id") REFERENCES "platform"."bridges"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tenant_accounts_person" ON "platform"."tenant_accounts" USING btree ("bridge_id","tenant_id","matrix_user_id");
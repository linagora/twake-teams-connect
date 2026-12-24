CREATE TABLE "platform"."tenant_setups" (
	"bridge_id" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"state" text NOT NULL,
	"failed_step" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_setups_bridge_id_tenant_id_pk" PRIMARY KEY("bridge_id","tenant_id")
);
--> statement-breakpoint
ALTER TABLE "platform"."tenant_setups" ADD CONSTRAINT "tenant_setups_bridge_id_bridges_id_fk" FOREIGN KEY ("bridge_id") REFERENCES "platform"."bridges"("id") ON DELETE no action ON UPDATE no action;
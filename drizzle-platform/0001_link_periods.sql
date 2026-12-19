CREATE TABLE "platform"."link_periods" (
	"bridge_id" text NOT NULL,
	"period_id" uuid NOT NULL,
	"matrix_user_id" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "link_periods_bridge_id_period_id_pk" PRIMARY KEY("bridge_id","period_id")
);

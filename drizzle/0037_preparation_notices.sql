CREATE TABLE "preparation_notices" (
	"matrix_user_id" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"told_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "preparation_notices_matrix_user_id_tenant_id_pk" PRIMARY KEY("matrix_user_id","tenant_id")
);

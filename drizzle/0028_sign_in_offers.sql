CREATE TABLE "sign_in_offers" (
	"matrix_user_id" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"offered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "sign_in_offers_matrix_user_id_tenant_id_pk" PRIMARY KEY("matrix_user_id","tenant_id")
);

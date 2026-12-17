CREATE TABLE "notification_service"."pairings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"matrix_user_id" text NOT NULL,
	"teams_user_id" uuid NOT NULL,
	"pushkey_hash" text NOT NULL,
	"paired_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pairings_pushkey_hash_unique" UNIQUE("pushkey_hash")
);

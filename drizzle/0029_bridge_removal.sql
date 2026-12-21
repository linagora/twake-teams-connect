CREATE TABLE "bridge_removal" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL
);

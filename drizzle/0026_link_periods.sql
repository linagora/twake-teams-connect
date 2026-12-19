CREATE TABLE "link_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"link_id" uuid NOT NULL,
	"matrix_user_id" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "link_periods_one_per_link" UNIQUE("link_id")
);
--> statement-breakpoint
-- Each link that exists gets its period, from the time it was made.
INSERT INTO "link_periods" ("link_id", "matrix_user_id", "tenant_id", "started_at")
SELECT "id", "matrix_user_id", "tenant_id", "linked_at" FROM "links";

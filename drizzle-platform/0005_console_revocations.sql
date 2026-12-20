CREATE TABLE "platform"."console_revocations" (
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"revoked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "console_revocations_kind_key_pk" PRIMARY KEY("kind","key")
);
--> statement-breakpoint
CREATE INDEX "console_revocations_expires_at" ON "platform"."console_revocations" USING btree ("expires_at");
CREATE TABLE "file_urls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"secret_hash" text NOT NULL,
	"event_id" text NOT NULL,
	"room_id" text NOT NULL,
	"content_uri" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "file_urls_secret_hash_unique" UNIQUE("secret_hash"),
	CONSTRAINT "file_urls_event_id_unique" UNIQUE("event_id")
);

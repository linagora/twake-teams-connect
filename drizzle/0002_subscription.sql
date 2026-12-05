CREATE TABLE "inbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"link_id" uuid NOT NULL,
	"subscription_id" text NOT NULL,
	"event" text NOT NULL,
	"resource" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"link_id" uuid PRIMARY KEY NOT NULL,
	"subscription_id" text,
	"client_state" text,
	"key_id" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone,
	"renewed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_subscription_id_unique" UNIQUE("subscription_id")
);
--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "room_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox" ADD CONSTRAINT "inbox_link_id_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_link_id_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_pending" ON "inbox" USING btree ("kind","id") WHERE state = 'pending';--> statement-breakpoint
CREATE INDEX "subscriptions_next_attempt" ON "subscriptions" USING btree ("next_attempt_at");
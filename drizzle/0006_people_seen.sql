CREATE TABLE "people_seen" (
	"link_id" uuid NOT NULL,
	"email" text NOT NULL,
	"teams_user_id" text NOT NULL,
	"type" text NOT NULL,
	CONSTRAINT "people_seen_link_id_email_pk" PRIMARY KEY("link_id","email")
);
--> statement-breakpoint
ALTER TABLE "people_seen" ADD CONSTRAINT "people_seen_link_id_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."links"("id") ON DELETE cascade ON UPDATE no action;
CREATE TABLE "platform"."agreements" (
	"bridge_id" text PRIMARY KEY NOT NULL,
	"form" text NOT NULL,
	"version" text,
	"language" text,
	"text" jsonb,
	"signatory" text,
	"position" text NOT NULL,
	"accepted_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"author_kind" text NOT NULL,
	"author_application" text,
	"author_role" text,
	"author_subject" text,
	"author_email" text,
	CONSTRAINT "agreements_hold_a_text_or_a_signatory" CHECK (("platform"."agreements"."form" = 'online' and "platform"."agreements"."version" is not null and "platform"."agreements"."language" is not null and "platform"."agreements"."text" is not null and "platform"."agreements"."signatory" is null) or ("platform"."agreements"."form" = 'paper' and "platform"."agreements"."version" is null and "platform"."agreements"."language" is null and "platform"."agreements"."text" is null and "platform"."agreements"."signatory" is not null)),
	CONSTRAINT "agreements_command_line_has_no_person" CHECK ("platform"."agreements"."author_kind" <> 'command-line' or ("platform"."agreements"."author_role" is null and "platform"."agreements"."author_subject" is null and "platform"."agreements"."author_email" is null and ("platform"."agreements"."author_application" is null or "platform"."agreements"."author_application" = 'command-line'))),
	CONSTRAINT "agreements_person_has_address_and_role_with_application" CHECK ("platform"."agreements"."author_kind" <> 'person' or ("platform"."agreements"."author_email" is not null and ("platform"."agreements"."author_application" is null) = ("platform"."agreements"."author_role" is null) and ("platform"."agreements"."author_application" is null or "platform"."agreements"."author_application" in ('console', 'dashboard', 'twake-pro')))),
	CONSTRAINT "agreements_person_has_subject_unless_named_by_application" CHECK ("platform"."agreements"."author_kind" <> 'person' or ("platform"."agreements"."author_subject" is null) = ("platform"."agreements"."author_application" is not null and "platform"."agreements"."author_application" in ('dashboard', 'twake-pro')))
);
--> statement-breakpoint
ALTER TABLE "platform"."agreements" ADD CONSTRAINT "agreements_bridge_id_bridges_id_fk" FOREIGN KEY ("bridge_id") REFERENCES "platform"."bridges"("id") ON DELETE no action ON UPDATE no action;
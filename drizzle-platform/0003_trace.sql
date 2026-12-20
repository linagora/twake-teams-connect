CREATE TABLE "platform"."trace" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "platform"."trace_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"author_kind" text NOT NULL,
	"author_subject" text,
	"author_email" text,
	"organization_id" text,
	"action" text NOT NULL,
	"targets" jsonb NOT NULL,
	"outcome" text NOT NULL,
	"step" text,
	"reason" text,
	CONSTRAINT "trace_person_has_subject_and_email" CHECK ("platform"."trace"."author_kind" <> 'person' or ("platform"."trace"."author_subject" is not null and "platform"."trace"."author_email" is not null))
);
--> statement-breakpoint
CREATE INDEX "trace_by_organization" ON "platform"."trace" USING btree ("organization_id","id");
CREATE TABLE "add_questions" (
	"room_id" text PRIMARY KEY NOT NULL,
	"matrix_user_id" text NOT NULL,
	"email" text NOT NULL,
	"rooms" text[] NOT NULL,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "add_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"matrix_user_id" text NOT NULL,
	"room_id" text NOT NULL,
	"email" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "add_requests_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
ALTER TABLE "member_changes" ALTER COLUMN "target" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "member_changes" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "member_changes" ADD COLUMN "answer_room_id" text;--> statement-breakpoint
ALTER TABLE "member_changes" ADD COLUMN "called_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "member_changes" ADD CONSTRAINT "member_changes_one_target" CHECK (("member_changes"."target" is not null and "member_changes"."email" is null and "member_changes"."answer_room_id" is null) or ("member_changes"."target" is null and "member_changes"."email" is not null and "member_changes"."answer_room_id" is not null));
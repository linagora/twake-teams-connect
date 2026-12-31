ALTER TABLE "platform"."bridges" ADD COLUMN "may_be_registered" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- A bridge made before this column saved nothing before its first call to the control plane, so that
-- nothing proves of any of them that it was never registered: each may be, and its deletion asks the
-- control plane.
UPDATE "platform"."bridges" SET "may_be_registered" = true;

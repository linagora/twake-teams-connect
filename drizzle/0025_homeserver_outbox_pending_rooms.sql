DROP INDEX "homeserver_outbox_pending";--> statement-breakpoint
CREATE INDEX "homeserver_outbox_pending_rooms" ON "homeserver_outbox" USING btree ("room_id","id") WHERE state = 'pending';
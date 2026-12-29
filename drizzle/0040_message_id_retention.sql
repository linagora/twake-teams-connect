CREATE INDEX "homeserver_outbox_finished" ON "homeserver_outbox" USING btree ("finished_at");--> statement-breakpoint
CREATE INDEX "homeserver_transactions_applied" ON "homeserver_transactions" USING btree ("applied_at");--> statement-breakpoint
CREATE INDEX "message_mappings_relayed" ON "message_mappings" USING btree ("relayed_at");--> statement-breakpoint
CREATE INDEX "relayed_images_handled" ON "relayed_images" USING btree ("handled_at");--> statement-breakpoint
CREATE INDEX "relayed_reactions_relayed" ON "relayed_reactions" USING btree ("relayed_at");--> statement-breakpoint
CREATE INDEX "sent_reactions_sent" ON "sent_reactions" USING btree ("sent_at");--> statement-breakpoint
CREATE INDEX "inbox_received" ON "inbox" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "send_queue_queued" ON "send_queue" USING btree ("queued_at");
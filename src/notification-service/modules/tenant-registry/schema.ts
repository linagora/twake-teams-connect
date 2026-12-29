import { text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { notificationService } from '../../schema.js';

// The home tenants that the service serves, unless its settings name the only one (ADR 0014): each
// by its Microsoft Entra id, with the server name and the public base URL of its organization's
// homeserver, which several home tenants may share, and the Teams app's id in its own org catalog,
// null where it has the app that the service's settings name.
export const tenants = notificationService.table('tenants', {
	id: uuid('id').primaryKey(),
	serverName: text('server_name').notNull(),
	homeserverUrl: text('homeserver_url').notNull(),
	teamsAppCatalogId: uuid('teams_app_catalog_id'),
	addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow()
});

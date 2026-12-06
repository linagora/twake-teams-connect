import { pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';

import type { TeamsUserType } from '../../product/port.js';
import { links } from '../link/schema.js';

// The people each link saw among the members of its chats, in its own tenant, where create chat
// reaches them, by the address Teams lists for them, so that the chat command finds them by it:
// only `chat` reads these addresses, and no log line holds one. An address names the person the
// link last saw with it, and goes with the link. Addresses and Teams user ids are lowercased:
// people type addresses in any case, and Entra's ids are GUIDs, whatever their case.
export const peopleSeen = pgTable(
	'people_seen',
	{
		linkId: uuid('link_id')
			.notNull()
			.references(() => links.id, { onDelete: 'cascade' }),
		email: text('email').notNull(),
		teamsUserId: text('teams_user_id').notNull(),
		// A chat lists an in-tenant guest with the role guest, which a 1:1 with them must give.
		type: text('type').$type<TeamsUserType>().notNull()
	},
	(table) => [primaryKey({ columns: [table.linkId, table.email] })]
);

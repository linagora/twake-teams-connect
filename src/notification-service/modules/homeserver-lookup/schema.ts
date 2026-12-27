import { text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { notificationService } from '../../schema.js';
import { tenants } from '../tenant-registry/schema.js';

// The codes that the Twake Chat tab hands to the window in which a Teams colleague signs in, each
// a hash and the home tenant whose homeserver it names again there. A home tenant that leaves the
// tenant registry takes its codes along.
export const signInCodes = notificationService.table('sign_in_codes', {
	codeHash: text('code_hash').primaryKey(),
	tenantId: uuid('tenant_id')
		.notNull()
		.references(() => tenants.id, { onDelete: 'cascade' }),
	madeAt: timestamp('made_at', { withTimezone: true }).notNull().defaultNow()
});

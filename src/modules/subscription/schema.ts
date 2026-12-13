import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { links } from '../link/schema.js';

export const SUBSCRIPTION_STATES = ['pending', 'active', 'unsupported'] as const;

// Each link's change notification subscription. A pending one waits for Graph to create it, and an
// unsupported one belongs to a link that cannot receive events. Each subscription Graph creates
// gets a random clientState of its own, sealed with the token encryption key, whose id it keeps.
export const subscriptions = pgTable(
	'subscriptions',
	{
		linkId: uuid('link_id')
			.primaryKey()
			.references(() => links.id, { onDelete: 'cascade' }),
		subscriptionId: text('subscription_id').unique(),
		// The subscription a relink replaced, made under the grant Microsoft refused, until the manager
		// has deleted it at Graph with the new access, or Graph refused to.
		replacedSubscriptionId: text('replaced_subscription_id'),
		clientState: text('client_state'),
		keyId: text('key_id'),
		state: text('state', { enum: SUBSCRIPTION_STATES }).notNull().default('pending'),
		expiresAt: timestamp('expires_at', { withTimezone: true }),
		renewedAt: timestamp('renewed_at', { withTimezone: true }),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
		// When a call to Teams that may pass later first failed since the last success, from which
		// the retry bounds count.
		teamsFailedAt: timestamp('teams_failed_at', { withTimezone: true })
	},
	(table) => [index('subscriptions_next_attempt').on(table.nextAttemptAt)]
);

import { sql } from 'drizzle-orm';
import {
	jsonb,
	pgSchema,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

// The platform's tables live in a Postgres schema of their own, as the notification service's do.
export const platform = pgSchema('platform');

// A bridge is `creating` until every step of its creation passed, then `running`; `deleting` from
// its deletion's first step until its last, then `deleted`.
export const BRIDGE_STATES = ['creating', 'running', 'deleting', 'deleted'] as const;
export type BridgeState = (typeof BRIDGE_STATES)[number];

// The bridge of each Twake Workplace B2B organization the platform runs (ADR 0009): where its
// organization's Twake Chat is, its tenants and allowlist in the bridge's own format, and its
// tokens and keys sealed with the platform's key. An organization has one bridge that is not
// deleted.
export const bridges = platform.table(
	'bridges',
	{
		id: text('id').primaryKey(),
		organizationId: text('organization_id').notNull(),
		serverName: text('server_name').notNull(),
		homeserverUrl: text('homeserver_url').notNull(),
		twakeChatUrl: text('twake_chat_url').notNull(),
		tenants: jsonb('tenants').notNull(),
		allowlist: jsonb('allowlist').notNull(),
		secrets: text('secrets').notNull(),
		secretsKeyId: text('secrets_key_id').notNull(),
		state: text('state', { enum: BRIDGE_STATES }).notNull().default('creating'),
		// The step of the creation or the deletion that failed last, until it passes.
		failedStep: text('failed_step'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
		deletedAt: timestamp('deleted_at', { withTimezone: true })
	},
	(table) => [
		uniqueIndex('bridges_one_per_organization')
			.on(table.organizationId)
			.where(sql`state <> 'deleted'`)
	]
);

// A copy of each bridge's link periods, which the statements read, and which stays once the
// bridge's own database is gone: a period copied again takes its end.
export const linkPeriods = platform.table(
	'link_periods',
	{
		bridgeId: text('bridge_id').notNull(),
		periodId: uuid('period_id').notNull(),
		matrixUserId: text('matrix_user_id').notNull(),
		tenantId: uuid('tenant_id').notNull(),
		startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
		endedAt: timestamp('ended_at', { withTimezone: true })
	},
	(table) => [primaryKey({ columns: [table.bridgeId, table.periodId] })]
);

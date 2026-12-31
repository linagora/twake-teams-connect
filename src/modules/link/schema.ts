import { index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { LINK_KINDS } from '../../notices.js';

// The sign-in URLs the bridge bot sent: the hash of each URL's token, bound to a Matrix account
// and a tenant, and the direct chat where the bot confirms the link. A URL keeps opening sign-ins
// until its tenant has a link that is not broken.
export const signInUrls = pgTable('sign_in_urls', {
	tokenHash: text('token_hash').primaryKey(),
	matrixUserId: text('matrix_user_id').notNull(),
	tenantId: uuid('tenant_id').notNull(),
	roomId: text('room_id').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

// Each visit of a sign-in URL: the hash of its single-use state, bound to the URL's account and
// tenant, the PKCE verifier sealed with the token encryption key, and an expiry.
export const pendingSignIns = pgTable(
	'pending_sign_ins',
	{
		stateHash: text('state_hash').primaryKey(),
		matrixUserId: text('matrix_user_id').notNull(),
		tenantId: uuid('tenant_id').notNull(),
		roomId: text('room_id').notNull(),
		codeVerifier: text('code_verifier').notNull(),
		keyId: text('key_id').notNull(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
	},
	(table) => [index('pending_sign_ins_expiry').on(table.expiresAt)]
);

// An internal user's link with a tenant: at most one per tenant, and a Teams account links once.
// The refresh token is sealed with the token encryption key, whose id it keeps. The bridge bot
// tells of the link's limits in the direct chat where it confirmed the link. brokenAt: when
// Microsoft stopped letting the bridge act through the account, until its user signs in again;
// the link keeps its portal rooms and its catch-up meanwhile. accountEmail: the address the account
// carried when the bridge last read it, null for a link made before the bridge kept it. toldEmail:
// the address of the allowlist entry that the bot last told the user their link does not use
// (addresses.ts).
export const links = pgTable(
	'links',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		matrixUserId: text('matrix_user_id').notNull(),
		tenantId: uuid('tenant_id').notNull(),
		kind: text('kind', { enum: LINK_KINDS }).notNull(),
		teamsUserId: text('teams_user_id').notNull(),
		refreshToken: text('refresh_token').notNull(),
		keyId: text('key_id').notNull(),
		roomId: text('room_id').notNull(),
		linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
		brokenAt: timestamp('broken_at', { withTimezone: true }),
		accountEmail: text('account_email'),
		toldEmail: text('told_email')
	},
	(table) => [
		unique('links_one_per_tenant').on(table.matrixUserId, table.tenantId),
		unique('links_one_per_teams_account').on(table.tenantId, table.teamsUserId)
	]
);

// When each link started and when it ended, kept once it ended, which the platform's statements
// read: one period per link, which a relink of the broken link continues, since it keeps the
// link's id.
export const linkPeriods = pgTable(
	'link_periods',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		linkId: uuid('link_id').notNull(),
		matrixUserId: text('matrix_user_id').notNull(),
		tenantId: uuid('tenant_id').notNull(),
		startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
		endedAt: timestamp('ended_at', { withTimezone: true })
	},
	(table) => [unique('link_periods_one_per_link').on(table.linkId)]
);

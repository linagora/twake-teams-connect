import { and, eq, or, sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { isSameTeamsUser, type TeamsUser } from '../../product/port.js';
import { links } from '../link/schema.js';

export type LinkRow = typeof links.$inferSelect;

// The links of Teams users, such as a chat's members or those who reacted.
export async function fetchMemberLinks(
	database: DatabaseHandle,
	members: readonly TeamsUser[]
): Promise<LinkRow[]> {
	if (members.length === 0) return [];
	return database.db
		.select()
		.from(links)
		.where(
			or(
				...members.map((member) =>
					and(
						eq(links.tenantId, member.tenantId),
						eq(sql`lower(${links.teamsUserId})`, member.teamsUserId.toLowerCase())
					)
				)
			)
		);
}

// Whether a Teams user is the account of one of the links.
export function makeIsLinked(linked: readonly LinkRow[]): (user: TeamsUser) => boolean {
	return (user) => linked.some((link) => isSameTeamsUser(link, user));
}

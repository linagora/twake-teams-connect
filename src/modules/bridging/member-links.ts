import { and, eq, or, sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { isSameTeamsUser, type ChatMember, type TeamsUser } from '../../product/port.js';
import { links } from '../link/schema.js';
import type { GroupChat } from './portal-room.js';

export type LinkRow = typeof links.$inferSelect;

export type GroupMembers = Pick<GroupChat, 'unlinked' | 'linkedUserIds'>;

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

// The members of a group chat as its portal room holds them: the Teams users without a link, each
// of whom gets a ghost, and the Matrix accounts of the linked internal users, whom the room invites.
export async function splitGroupMembers(
	database: DatabaseHandle,
	members: readonly ChatMember[]
): Promise<GroupMembers> {
	const linked = await fetchMemberLinks(database, members);
	const isLinked = makeIsLinked(linked);
	return {
		unlinked: members.filter((member) => !isLinked(member)),
		linkedUserIds: linked.map(({ matrixUserId }) => matrixUserId)
	};
}

import { and, eq, inArray, or, sql } from 'drizzle-orm';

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

// The links of the Teams accounts with these ids, in any tenant: for the users whose reaction a
// portal room shows and Teams no longer lists, whose tenant the room does not keep. Ids come
// lowercased, as the portal room keeps them.
export async function fetchLinksByTeamsUserIds(
	database: DatabaseHandle,
	teamsUserIds: readonly string[]
): Promise<LinkRow[]> {
	if (teamsUserIds.length === 0) return [];
	return database.db
		.select()
		.from(links)
		.where(or(...teamsUserIds.map((id) => eq(sql`lower(${links.teamsUserId})`, id))));
}

// The links with these ids; one that ended is not among them.
export async function fetchLinksByIds(
	database: DatabaseHandle,
	linkIds: readonly string[]
): Promise<LinkRow[]> {
	if (linkIds.length === 0) return [];
	return database.db
		.select()
		.from(links)
		.where(inArray(links.id, [...new Set(linkIds)]));
}

// The Matrix users among those given who have a link, in any tenant, broken or not.
export async function fetchUsersWithLinks(
	database: DatabaseHandle,
	userIds: readonly string[]
): Promise<ReadonlySet<string>> {
	if (userIds.length === 0) return new Set();
	const linked = await database.db
		.selectDistinct({ matrixUserId: links.matrixUserId })
		.from(links)
		.where(inArray(links.matrixUserId, [...userIds]));
	return new Set(linked.map(({ matrixUserId }) => matrixUserId));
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

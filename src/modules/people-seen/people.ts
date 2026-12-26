import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { reportError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import {
	isSameTeamsUser,
	type AdapterResult,
	type ChatMember,
	type ChatMembers,
	type LinkAccess,
	type ResolvedIdentity,
	type TeamsAdapter,
	type TeamsUserType
} from '../../product/port.js';
import { links } from '../link/schema.js';
import { peopleSeen } from './schema.js';

export interface PeopleSeenDeps {
	readonly database: DatabaseHandle;
	readonly adapter: TeamsAdapter;
	readonly logger: Logger;
}

type PersonSeen = typeof peopleSeen.$inferInsert;

// Lists the chat's members with the link's access, and saves the people the link sees among them.
// Saving them serves the chat command only: a failure, such as a link that ended meanwhile, is
// reported, and the listing goes on.
export async function fetchMembersAndSavePeopleSeen(
	deps: PeopleSeenDeps,
	linkId: string,
	access: LinkAccess,
	chatId: string
): Promise<AdapterResult<ChatMembers>> {
	const listed = await deps.adapter.listMembers(access, chatId);
	if (!listed.ok) return listed;
	try {
		await savePeopleSeen(deps.database, linkId, access, listed.value.members);
	} catch (error: unknown) {
		reportError(deps.logger, error, { linkId }, 'people seen not saved');
	}
	return listed;
}

// For each link of the user that saw a person with one of the addresses, those addresses, lowercased.
export async function fetchAddressesSeenByLinks(
	tx: DatabaseTransaction,
	matrixUserId: string,
	emails: readonly string[]
): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
	const rows = await tx
		.select({ linkId: peopleSeen.linkId, email: peopleSeen.email })
		.from(peopleSeen)
		.innerJoin(links, eq(links.id, peopleSeen.linkId))
		.where(
			and(
				eq(links.matrixUserId, matrixUserId),
				inArray(
					peopleSeen.email,
					emails.map((email) => email.toLowerCase())
				)
			)
		);
	const seen = new Map<string, Set<string>>();
	for (const { linkId, email } of rows) {
		seen.set(linkId, (seen.get(linkId) ?? new Set<string>()).add(email));
	}
	return seen;
}

// Of these addresses, those of a person the link saw who has a link too, lowercased: a link of the
// link's tenant whose Teams account is theirs, as `fetchMemberLinks` finds the links of a chat's
// members, whichever internal user holds it and whether it is broken. A person whose link is in
// another tenant has another Teams account there, which is not the one the link saw.
export async function fetchAddressesOfLinkedPeopleSeen(
	tx: DatabaseTransaction,
	linkId: string,
	emails: readonly string[]
): Promise<ReadonlySet<string>> {
	const seeing = alias(links, 'seeing_link');
	const linkedPerson = alias(links, 'linked_person');
	const rows = await tx
		.select({ email: peopleSeen.email })
		.from(peopleSeen)
		.innerJoin(seeing, eq(seeing.id, peopleSeen.linkId))
		.innerJoin(
			linkedPerson,
			and(
				eq(linkedPerson.tenantId, seeing.tenantId),
				eq(sql`lower(${linkedPerson.teamsUserId})`, peopleSeen.teamsUserId)
			)
		)
		.where(
			and(
				eq(peopleSeen.linkId, linkId),
				inArray(
					peopleSeen.email,
					emails.map((email) => email.toLowerCase())
				)
			)
		);
	return new Set(rows.map(({ email }) => email));
}

// The person the link saw with that address, named by their Teams user id in the link's tenant.
export async function findPersonSeen(
	database: DatabaseHandle,
	linkId: string,
	email: string
): Promise<ResolvedIdentity | null> {
	return findSeen(database, linkId, eq(peopleSeen.email, email.toLowerCase()));
}

// The person an address names through a link: the one the link saw with it, named by their Teams user
// id, or else the address in the link's tenant, which Teams finds or does not when it is used
// (docs/decisions.md, "Chat finds the people each link saw, in its own tenant", and "An address
// names a partner by user principal name, unchecked"). The chat command and the add command name a
// person so.
export async function resolveAddress(
	deps: Pick<PeopleSeenDeps, 'database' | 'adapter'>,
	linkId: string,
	access: LinkAccess,
	email: string
): Promise<AdapterResult<ResolvedIdentity>> {
	const seen = await findPersonSeen(deps.database, linkId, email);
	return seen === null ? deps.adapter.resolveIdentity(access, email) : { ok: true, value: seen };
}

// The person the link saw with that Teams user id, who is the one of a ghost for a Matrix user.
export async function findPersonSeenById(
	database: DatabaseHandle,
	linkId: string,
	teamsUserId: string
): Promise<ResolvedIdentity | null> {
	return findSeen(database, linkId, eq(peopleSeen.teamsUserId, teamsUserId.toLowerCase()));
}

async function findSeen(
	database: DatabaseHandle,
	linkId: string,
	condition: SQL
): Promise<ResolvedIdentity | null> {
	const [person] = await database.db
		.select({
			tenantId: links.tenantId,
			teamsUserId: peopleSeen.teamsUserId,
			type: peopleSeen.type
		})
		.from(peopleSeen)
		.innerJoin(links, eq(links.id, peopleSeen.linkId))
		.where(and(eq(peopleSeen.linkId, linkId), condition))
		.limit(1);
	if (person === undefined) return null;
	return {
		tenantId: person.tenantId,
		userReference: person.teamsUserId,
		type: person.type,
		isVerified: true
	};
}

// The members of the link's own tenant who have an address, its own account aside: create chat
// reaches no one in another tenant. A row that has not changed is not written again.
async function savePeopleSeen(
	database: DatabaseHandle,
	linkId: string,
	access: LinkAccess,
	members: readonly ChatMember[]
): Promise<void> {
	const people = new Map<string, PersonSeen>();
	for (const member of members) {
		if (
			member.email === null ||
			member.tenantId.toLowerCase() !== access.tenantId.toLowerCase() ||
			isSameTeamsUser(member, access)
		) {
			continue;
		}
		const email = member.email.toLowerCase();
		// One statement may not write a row twice: of two members with one address, the first wins.
		if (!people.has(email)) {
			people.set(email, {
				linkId,
				email,
				teamsUserId: member.teamsUserId.toLowerCase(),
				type: computeMemberType(member)
			});
		}
	}
	if (people.size === 0) return;
	await database.db
		.insert(peopleSeen)
		.values([...people.values()])
		.onConflictDoUpdate({
			target: [peopleSeen.linkId, peopleSeen.email],
			set: { teamsUserId: sql`excluded.teams_user_id`, type: sql`excluded.type` },
			setWhere: sql`(${peopleSeen.teamsUserId}, ${peopleSeen.type}) is distinct from (excluded.teams_user_id, excluded.type)`
		});
}

// A chat lists an in-tenant guest with the role guest (feasibility study, §8.5, I5).
function computeMemberType(member: ChatMember): TeamsUserType {
	return member.roles.includes('guest') ? 'Guest' : 'Member';
}

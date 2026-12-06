import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';

import type { DatabaseTransaction } from '../../infra/db.js';
import type { Notice } from '../../notices.js';
import { hasEmailDomain, type Allowlist } from '../link/allowlist.js';
import { links } from '../link/schema.js';
import { findLinkThatSaw } from '../people-seen/people.js';
import { chatRequests } from './schema.js';

// A `chat <email>` the bridge bot received in its direct chat with the user.
export interface ChatCommand {
	readonly userId: string;
	readonly roomId: string;
	// The rest of the message after the command's name.
	readonly argument: string;
}

const addressSchema = z.email();

type UserLink = Pick<typeof links.$inferSelect, 'id' | 'tenantId' | 'kind'>;

// Takes the request for the chat request worker, which answers once the chat is open or cannot
// be, and returns null; or returns the notice that answers it at once.
export async function requestChat(
	tx: DatabaseTransaction,
	allowlist: Allowlist,
	command: ChatCommand
): Promise<Notice | null> {
	if (allowlist.findUser(command.userId) === null) return { kind: 'notOnAllowlist' };
	const words = command.argument.split(/\s+/).filter((word) => word !== '');
	const [email] = words;
	if (email === undefined || words.some((word) => !addressSchema.safeParse(word).success)) {
		return { kind: 'chatUsage' };
	}
	if (words.length > 1) return { kind: 'groupChatNotYet' };
	const userLinks: UserLink[] = await tx
		.select({ id: links.id, tenantId: links.tenantId, kind: links.kind })
		.from(links)
		.where(eq(links.matrixUserId, command.userId))
		.orderBy(asc(links.linkedAt));
	// Without a link, no chat started from Teams would reach the user either.
	if (userLinks.length === 0) return { kind: 'noLink', tenant: null };
	const linkId = await findRequestLink(tx, allowlist, command.userId, userLinks, email);
	if (linkId === null) return { kind: 'chatUnsupported', email };
	await tx.insert(chatRequests).values({
		matrixUserId: command.userId,
		roomId: command.roomId,
		linkId,
		email
	});
	return null;
}

// The oldest link that saw a person with that address; otherwise, the oldest guest link in a
// partner tenant the address's domain belongs to (docs/decisions.md, "Chat finds the people each
// link saw, in its own tenant").
async function findRequestLink(
	tx: DatabaseTransaction,
	allowlist: Allowlist,
	matrixUserId: string,
	userLinks: readonly UserLink[],
	email: string
): Promise<string | null> {
	const sawThem = await findLinkThatSaw(tx, matrixUserId, email);
	if (sawThem !== null) return sawThem;
	const byDomain = userLinks.find((link) => {
		const tenant = allowlist.findTenant(link.tenantId);
		return link.kind === 'guest' && tenant !== null && hasEmailDomain(tenant, email);
	});
	return byDomain?.id ?? null;
}

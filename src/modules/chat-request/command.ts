import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';

import type { DatabaseTransaction } from '../../infra/db.js';
import type { Notice } from '../../notices.js';
import { hasEmailDomain, listPreparingTenants, type Allowlist } from '../link/allowlist.js';
import { links } from '../link/schema.js';
import {
	fetchAddressesOfLinkedPeopleSeen,
	fetchAddressesSeenByLinks
} from '../people-seen/people.js';
import { chatRequests } from './schema.js';

// A `chat <email> [<email> ...]` the bridge bot received in its direct chat with the user.
export interface ChatCommand {
	readonly userId: string;
	readonly roomId: string;
	// The rest of the message after the command's name.
	readonly argument: string;
}

const addressSchema = z.email();

// The most addresses one `chat` command takes, as typed. Teams takes 250 people in a private chat and
// 200 members added at once (Microsoft Learn, "Limits and specifications for Microsoft Teams",
// updated 2026-12-15, read 2026-12-31), but the bridge resolves each address with a call of its own
// and gives each person without a link a ghost, so that the work of a request grows with its
// addresses: a command typed by hand names far fewer.
export const MAX_CHAT_ADDRESSES = 20;

// The addresses a `chat` command names, each once, in the order typed with the spelling of its first
// occurrence, or null when it names none, more than it takes, or a word that is no address.
export function parseChatAddresses(argument: string): string[] | null {
	const words = argument.split(/\s+/).filter((word) => word !== '');
	if (words.length === 0 || words.length > MAX_CHAT_ADDRESSES) return null;
	if (words.some((word) => !addressSchema.safeParse(word).success)) return null;
	return removeRepeatedAddresses(words);
}

type UserLink = Pick<typeof links.$inferSelect, 'id' | 'tenantId' | 'kind'>;

// Takes the request for the chat request worker, which answers once the chat is open or cannot
// be, and returns null; or returns the notice that answers it at once.
export async function requestChat(
	tx: DatabaseTransaction,
	allowlist: Allowlist,
	command: ChatCommand
): Promise<Notice | null> {
	const user = allowlist.findUser(command.userId);
	if (user === null) return { kind: 'notOnAllowlist' };
	const emails = parseChatAddresses(command.argument);
	if (emails === null) return { kind: 'chatUsage' };
	const userLinks: UserLink[] = await tx
		.select({ id: links.id, tenantId: links.tenantId, kind: links.kind })
		.from(links)
		.where(eq(links.matrixUserId, command.userId))
		.orderBy(asc(links.linkedAt));
	// Without a link, no chat started from Teams would reach the user either. The answer tells why the
	// user has none yet where the access to their tenants is being prepared (#386).
	const linkedTenantIds = new Set(userLinks.map(({ tenantId }) => tenantId));
	const preparing = listPreparingTenants(user, linkedTenantIds);
	if (userLinks.length === 0) {
		return { kind: 'noLink', tenant: null, preparing: preparing.map(({ name }) => name) };
	}
	const choice = await chooseRequestLink(tx, allowlist, command.userId, userLinks, emails);
	if (choice.kind === 'unreachable') {
		// An address of a tenant whose access is being prepared for the user is reached once it is
		// ready: the chat is not unsupported, it waits. The answer names the one of those addresses that
		// sorts first, and none of the others, so that the order the user typed the addresses in changes
		// nothing to it, whether they are mixed with addresses that no tenant of the user reaches or not.
		const waiting = choice.emails
			.flatMap((email) => {
				const tenant = preparing.find((candidate) => hasEmailDomain(candidate, email));
				return tenant === undefined ? [] : [{ email, tenant }];
			})
			.sort((one, other) => one.email.toLowerCase().localeCompare(other.email.toLowerCase()))[0];
		return waiting === undefined
			? { kind: 'chatUnsupported', email: choice.emails[0] }
			: { kind: 'chatBeingPrepared', email: waiting.email, tenant: waiting.tenant.name };
	}
	if (choice.kind === 'noCommonLink') return { kind: 'groupChatNoLink' };
	// People who all have a link talk in Twake Chat already, and no room would mirror a Teams chat of
	// theirs: the bridge creates none (docs/decisions.md, 2026-12-24, "The command checks that a
	// group's people all have a link when it takes the request"). One address is no group.
	if (emails.length > 1 && (await areAllPeopleSeenAndLinked(tx, choice.linkId, emails))) {
		return { kind: 'groupChatAllLinked', emails: emails.join(', ') };
	}
	await tx.insert(chatRequests).values({
		matrixUserId: command.userId,
		roomId: command.roomId,
		linkId: choice.linkId,
		emails
	});
	return null;
}

// Whether a link reaches an address: a person it saw has it, which `isSeen` says, or the link is a
// guest link in the partner tenant whose email domains hold the address's domain (docs/decisions.md,
// "Chat finds the people each link saw, in its own tenant"). The add command asks it too, of the
// link that reaches the group's chat.
export function doesLinkReach(
	link: Pick<typeof links.$inferSelect, 'tenantId' | 'kind'>,
	allowlist: Allowlist,
	isSeen: boolean,
	email: string
): boolean {
	if (isSeen) return true;
	const tenant = allowlist.findTenant(link.tenantId);
	return link.kind === 'guest' && tenant !== null && hasEmailDomain(tenant, email);
}

// An address typed twice, in any case, names one person: the first spelling stays.
function removeRepeatedAddresses(words: readonly string[]): string[] {
	const typed = new Set<string>();
	return words.filter((word) => {
		const address = word.toLowerCase();
		if (typed.has(address)) return false;
		typed.add(address);
		return true;
	});
}

// Whether each address names a person the link saw who has a link too, which the bridge knows from
// its database alone. An address the link never saw, which a guest link reaches by its tenant's
// domain, is not known to name a person with a link.
async function areAllPeopleSeenAndLinked(
	tx: DatabaseTransaction,
	linkId: string,
	emails: readonly string[]
): Promise<boolean> {
	const linked = await fetchAddressesOfLinkedPeopleSeen(tx, linkId, emails);
	return emails.every((email) => linked.has(email.toLowerCase()));
}

type RequestLinkChoice =
	| { readonly kind: 'link'; readonly linkId: string }
	// Each address that no link reaches, in the order typed, the first of which the answer names unless
	// one is of a tenant being prepared.
	| { readonly kind: 'unreachable'; readonly emails: readonly [string, ...string[]] }
	| { readonly kind: 'noCommonLink' };

// The link the chat goes through: of those that reach every address, the one that saw the most of
// them, since it names the most people exactly, then the oldest (docs/decisions.md, 2026-12-24,
// "A chat command with several addresses opens a Teams group chat through the one link that reaches
// them all").
async function chooseRequestLink(
	tx: DatabaseTransaction,
	allowlist: Allowlist,
	matrixUserId: string,
	userLinks: readonly UserLink[],
	emails: readonly string[]
): Promise<RequestLinkChoice> {
	const seenByLink = await fetchAddressesSeenByLinks(tx, matrixUserId, emails);
	const reaches = (link: UserLink, email: string): boolean =>
		doesLinkReach(
			link,
			allowlist,
			seenByLink.get(link.id)?.has(email.toLowerCase()) === true,
			email
		);
	const [firstUnreachable, ...otherUnreachable] = emails.filter(
		(email) => !userLinks.some((link) => reaches(link, email))
	);
	if (firstUnreachable !== undefined) {
		return { kind: 'unreachable', emails: [firstUnreachable, ...otherUnreachable] };
	}
	const [oldest, ...others] = userLinks.filter((link) =>
		emails.every((email) => reaches(link, email))
	);
	if (oldest === undefined) return { kind: 'noCommonLink' };
	const countSeen = (link: UserLink): number => seenByLink.get(link.id)?.size ?? 0;
	const best = others.reduce(
		(chosen, link) => (countSeen(link) > countSeen(chosen) ? link : chosen),
		oldest
	);
	return { kind: 'link', linkId: best.id };
}

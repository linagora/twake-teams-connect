import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { DatabaseTransaction } from '../../infra/db.js';
import { ADD_QUESTION_MINUTES, type Notice } from '../../notices.js';
import { portalRooms } from '../bridging/schema.js';
import { doesLinkReach } from '../chat-request/command.js';
import { listPreparingTenants, type Allowlist } from '../link/allowlist.js';
import { links } from '../link/schema.js';
import { queueAdditionByAddress } from '../member-changes/queue.js';
import { fetchAddressesSeenByLinks } from '../people-seen/people.js';
import { addQuestions, addRequests } from './schema.js';

// How long a question waits for its number, as the database's clock counts it.
export const QUESTION_LIFETIME_SECONDS = ADD_QUESTION_MINUTES * 60;

const addressSchema = z.email();

// An `add <email>` the bridge bot received in its direct chat with the user.
export interface AddCommand {
	readonly userId: string;
	// The bridge bot's direct chat, where the answer goes.
	readonly roomId: string;
	readonly eventId: string;
	// The rest of the message after the command's name.
	readonly argument: string;
}

// Takes the request for the add request worker, which lists the groups the user is in and goes on
// from there, and returns null; or returns the notice that answers it at once. It answers at once
// from the database alone what needs no group to be known: a user off the allowlist, a command that
// does not name one address, a user with no link, and an address that none of the user's links
// reaches, whatever the group (docs/decisions.md, 2026-12-26, #436). The link that reaches the group's
// chat is the one that adds the person, and is looked for once the group is known: it may be another
// link, which does not reach the address, and the answer is the same.
export async function requestAddition(
	tx: DatabaseTransaction,
	allowlist: Allowlist,
	command: AddCommand
): Promise<Notice | null> {
	const user = allowlist.findUser(command.userId);
	if (user === null) return { kind: 'notOnAllowlist' };
	const words = command.argument.split(/\s+/).filter((word) => word !== '');
	const [email, ...others] = words;
	if (email === undefined || others.length > 0 || !addressSchema.safeParse(email).success) {
		return { kind: 'addUsage' };
	}
	const userLinks = await tx
		.select({ id: links.id, tenantId: links.tenantId, kind: links.kind })
		.from(links)
		.where(eq(links.matrixUserId, command.userId))
		.orderBy(asc(links.linkedAt));
	if (userLinks.length === 0) {
		// The answer tells why the user has none yet where the access to their tenants is being prepared,
		// as the chat command's does (#386).
		const preparing = listPreparingTenants(user, new Set());
		return { kind: 'noLink', tenant: null, preparing: preparing.map(({ name }) => name) };
	}
	const seenByLink = await fetchAddressesSeenByLinks(tx, command.userId, [email]);
	const isReached = userLinks.some((link) =>
		doesLinkReach(
			link,
			allowlist,
			seenByLink.get(link.id)?.has(email.toLowerCase()) === true,
			email
		)
	);
	if (!isReached) return { kind: 'addUnreachable', email };
	await tx
		.insert(addRequests)
		.values({
			eventId: command.eventId,
			matrixUserId: command.userId,
			roomId: command.roomId,
			email
		})
		.onConflictDoNothing();
	return null;
}

// A text of the direct chat is a number when it holds digits alone, with spaces around them: "01" is
// 1, and "0" is no group's. A number too large to count is read as a number no group bears.
export function parseQuestionNumber(text: string): number | null {
	const match = /^\s*(\d+)\s*$/u.exec(text);
	return match?.[1] === undefined ? null : Number(match[1]);
}

// What a number made of the question of the direct chat: none waited, so that the number is an
// unknown command; or the question answered it, with the notice that tells it, null when the person
// is queued for the addition and the answer comes when it ends.
export type QuestionAnswer =
	{ readonly kind: 'unasked' } | { readonly kind: 'answered'; readonly notice: Notice | null };

// A number answers the last question asked in the direct chat, if it waits still, by the group it
// listed at that place: the rooms the question kept, in the order it showed them, whatever opened or
// closed since. A number no group bears asks again and keeps the question; one whose room the bridge
// no longer relays says so and keeps it too; the others end it and queue the addition, in the
// transaction that applies the message. The question's row is locked, so that two numbers applied at
// once queue one addition, and the room's, so that a room that closes meanwhile fails neither.
export async function answerQuestion(
	tx: DatabaseTransaction,
	command: {
		readonly userId: string;
		readonly roomId: string;
		readonly eventId: string;
		readonly number: number;
	}
): Promise<QuestionAnswer> {
	const [question] = await tx
		.select()
		.from(addQuestions)
		.where(
			and(
				eq(addQuestions.roomId, command.roomId),
				eq(addQuestions.matrixUserId, command.userId),
				gt(addQuestions.askedAt, sql`now() - make_interval(secs => ${QUESTION_LIFETIME_SECONDS})`)
			)
		)
		.for('update');
	if (question === undefined) return { kind: 'unasked' };
	const chosenRoomId =
		Number.isSafeInteger(command.number) && command.number >= 1
			? question.rooms[command.number - 1]
			: undefined;
	if (chosenRoomId === undefined) {
		return { kind: 'answered', notice: { kind: 'addWrongNumber', count: question.rooms.length } };
	}
	const [group] = await tx
		.select({ roomId: portalRooms.roomId, teamsChatId: portalRooms.teamsChatId })
		.from(portalRooms)
		.where(
			and(
				eq(portalRooms.roomId, chosenRoomId),
				eq(portalRooms.chatType, 'group'),
				isNull(portalRooms.encryptedAt)
			)
		)
		.for('share');
	if (group === undefined) return { kind: 'answered', notice: { kind: 'addGroupGone' } };
	await queueAdditionByAddress(tx, {
		eventId: command.eventId,
		roomId: group.roomId,
		teamsChatId: group.teamsChatId,
		matrixUserId: command.userId,
		email: question.email,
		answerRoomId: command.roomId
	});
	await tx.delete(addQuestions).where(eq(addQuestions.roomId, command.roomId));
	return { kind: 'answered', notice: null };
}

// Any command of the direct chat ends the question it holds, the next add included, whose own
// question comes after.
export async function endQuestion(tx: DatabaseTransaction, roomId: string): Promise<void> {
	await tx.delete(addQuestions).where(eq(addQuestions.roomId, roomId));
}

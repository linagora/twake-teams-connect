import { eq } from 'drizzle-orm';

import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { EventHandler } from '../../homeserver/transactions.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { portalRooms } from '../bridging/schema.js';
import { links } from '../link/schema.js';
import { memberChanges, type MemberChangeKind } from './schema.js';

export interface MemberChangeHandlerDeps {
	readonly botUserId: string;
	readonly isBridgeUser: (userId: string) => boolean;
	readonly logger: Logger;
}

// Queues each invite and each removal of a group's portal room that carries a member change (#15),
// once, in the transaction that applies its homeserver transaction, for the member change worker.
// Any other invite is revoked at once, with a notice to its sender that says why: everyone in the
// room is in the chat, and a Matrix user reaches a Teams chat only through a link they made. So is
// every invite into a 1:1's portal room, which holds two members, and into a room the bridge found
// encrypted, which it relays no more (#12). The bridge's own events never come here: the
// transactions endpoint leaves out those of its bot and its ghosts. The bot's own invite is left to
// the bot, which declines it.
export function makeMemberChangeHandler(deps: MemberChangeHandlerDeps): EventHandler {
	return async (tx, event, afterCommit, transactionId) => {
		if (event.kind !== 'invite' && event.kind !== 'memberRemoval') return;
		const target = event.kind === 'invite' ? event.invitee : event.removed;
		if (target === deps.botUserId) return;
		const { eventId, roomId, sender } = event;
		const [room] = await tx
			.select({
				teamsChatId: portalRooms.teamsChatId,
				chatType: portalRooms.chatType,
				encryptedAt: portalRooms.encryptedAt
			})
			.from(portalRooms)
			.where(eq(portalRooms.roomId, roomId));
		if (room === undefined) return;
		const ids = { transactionId, eventId, roomId };
		const isOpenGroup = room.chatType === 'group' && room.encryptedAt === null;
		if (event.kind === 'invite' && !isOpenGroup) {
			await enqueueHomeserverAction(tx, { kind: 'revokeInvite', roomId, invitee: target });
			afterCommit(async () => {
				deps.logger.info(ids, 'invite into a portal room queued for revocation');
			});
			return;
		}
		if (!isOpenGroup) return;
		const isCarried = (await hasLink(tx, sender)) && (await isGhostOrLinked(tx, deps, target));
		if (!isCarried) {
			if (event.kind === 'invite') {
				await enqueueHomeserverAction(tx, {
					kind: 'revokeInvite',
					roomId,
					invitee: target,
					explanation: {
						notice: { kind: 'inviteRevokedGroup' },
						audience: { kind: 'person', matrixUserId: sender }
					}
				});
				afterCommit(async () => {
					deps.logger.info(ids, 'invite into a group portal room queued for revocation');
				});
			}
			return;
		}
		const kind: MemberChangeKind = event.kind === 'invite' ? 'addition' : 'removal';
		const queued = await tx
			.insert(memberChanges)
			.values({
				eventId,
				kind,
				roomId,
				teamsChatId: room.teamsChatId,
				matrixUserId: sender,
				target
			})
			.onConflictDoNothing()
			.returning({ eventId: memberChanges.eventId });
		afterCommit(async () => {
			deps.logger.info(
				{ ...ids, kind },
				queued.length === 0 ? 'member change already queued' : 'member change queued'
			);
		});
	};
}

async function hasLink(tx: DatabaseTransaction, matrixUserId: string): Promise<boolean> {
	const [link] = await tx
		.select({ id: links.id })
		.from(links)
		.where(eq(links.matrixUserId, matrixUserId))
		.limit(1);
	return link !== undefined;
}

// A person the room may hold besides the bridge bot: the ghost of a Teams user, or an internal user
// with a link.
async function isGhostOrLinked(
	tx: DatabaseTransaction,
	deps: MemberChangeHandlerDeps,
	matrixUserId: string
): Promise<boolean> {
	return deps.isBridgeUser(matrixUserId) || (await hasLink(tx, matrixUserId));
}

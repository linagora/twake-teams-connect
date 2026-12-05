import { and, eq } from 'drizzle-orm';

import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { InviteEvent, TextEvent } from '../../homeserver/events.js';
import type { EventHandler } from '../../homeserver/transactions.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { Notice } from '../../notices.js';
import { findCommandName } from './commands.js';
import { botDirectChats } from './schema.js';

export interface BotContext {
	readonly botUserId: string;
	readonly homeserverName: string;
}

// The bridge bot works in direct chats with users of its own homeserver, and declines any other
// invite.
export function makeBotEventHandler(context: BotContext): EventHandler {
	return async (tx, event) => {
		switch (event.kind) {
			case 'invite':
				return handleInvite(tx, context, event);
			case 'text':
				return handleText(tx, event);
		}
	};
}

async function handleInvite(
	tx: DatabaseTransaction,
	context: BotContext,
	invite: InviteEvent
): Promise<void> {
	if (invite.invitee !== context.botUserId) return;
	if (!invite.isDirect || !invite.sender.endsWith(`:${context.homeserverName}`)) {
		await enqueueHomeserverAction(tx, { kind: 'leave', roomId: invite.roomId });
		return;
	}
	await tx
		.insert(botDirectChats)
		.values({ roomId: invite.roomId, userId: invite.sender })
		.onConflictDoNothing();
	await enqueueHomeserverAction(tx, { kind: 'join', roomId: invite.roomId });
}

async function handleText(tx: DatabaseTransaction, message: TextEvent): Promise<void> {
	const chats = await tx
		.select({ roomId: botDirectChats.roomId })
		.from(botDirectChats)
		.where(
			and(eq(botDirectChats.roomId, message.roomId), eq(botDirectChats.userId, message.sender))
		)
		.limit(1);
	if (chats.length === 0) return;
	await enqueueHomeserverAction(tx, {
		kind: 'notice',
		roomId: message.roomId,
		notice: computeAnswer(message.text)
	});
}

function computeAnswer(text: string): Notice {
	const command = findCommandName(text);
	if (command === null) return { kind: 'unknownCommand' };
	if (command === 'help') return { kind: 'help' };
	return { kind: 'commandNotAvailableYet', command };
}

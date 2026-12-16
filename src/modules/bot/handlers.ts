import { and, eq } from 'drizzle-orm';

import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { InviteEvent, TextEvent } from '../../homeserver/events.js';
import type { AfterCommit, EventHandler } from '../../homeserver/transactions.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { Notice } from '../../notices.js';
import { requestChat } from '../chat-request/command.js';
import type { Allowlist } from '../link/allowlist.js';
import type { LinkCommands } from '../link/commands.js';
import { parseCommand } from './commands.js';
import { botDirectChats } from './schema.js';

export interface BotContext {
	readonly botUserId: string;
	readonly homeserverName: string;
	readonly allowlist: Allowlist;
	readonly linkCommands: LinkCommands;
}

// The bridge bot works in direct chats with users of its own homeserver, and declines any other
// invite.
export function makeBotEventHandler(context: BotContext): EventHandler {
	return async (tx, event, afterCommit) => {
		switch (event.kind) {
			case 'invite':
				return handleInvite(tx, context, event);
			case 'text':
				return handleText(tx, context, event, afterCommit);
			// An emote, an image, a file, a reaction, a redaction, an edit, another message or a room's
			// encryption is no command.
			case 'encryption':
			case 'emote':
			case 'image':
			case 'file':
			case 'reaction':
			case 'redaction':
			case 'edit':
			case 'other':
				return;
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

async function handleText(
	tx: DatabaseTransaction,
	context: BotContext,
	message: TextEvent,
	afterCommit: AfterCommit
): Promise<void> {
	const chats = await tx
		.select({ roomId: botDirectChats.roomId })
		.from(botDirectChats)
		.where(
			and(eq(botDirectChats.roomId, message.roomId), eq(botDirectChats.userId, message.sender))
		)
		.limit(1);
	if (chats.length === 0) return;
	const notice = await applyCommand(tx, context, message, afterCommit);
	if (notice === null) return;
	await enqueueHomeserverAction(tx, { kind: 'notice', roomId: message.roomId, notice });
}

// Runs the message's command, if it is one, and returns the notice that answers it, or null for a
// command that a worker answers later.
async function applyCommand(
	tx: DatabaseTransaction,
	context: BotContext,
	message: TextEvent,
	afterCommit: AfterCommit
): Promise<Notice | null> {
	const command = parseCommand(message.text);
	if (command === null) return { kind: 'unknownCommand' };
	switch (command.name) {
		case 'help':
			return { kind: 'help' };
		case 'link':
			return context.linkCommands.issueSignInUrls(tx, message.sender, message.roomId);
		case 'status':
			return context.linkCommands.fetchStatus(tx, message.sender);
		case 'unlink':
			return context.linkCommands.unlink(
				tx,
				message.sender,
				command.argument === '' ? null : command.argument,
				afterCommit
			);
		case 'chat':
			return requestChat(tx, context.allowlist, {
				userId: message.sender,
				roomId: message.roomId,
				argument: command.argument
			});
	}
}

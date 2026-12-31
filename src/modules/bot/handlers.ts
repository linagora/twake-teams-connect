import { and, eq } from 'drizzle-orm';

import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { EncryptionEvent, InviteEvent, TextEvent } from '../../homeserver/events.js';
import type { AfterCommit, EventHandler } from '../../homeserver/transactions.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { Notice } from '../../notices.js';
import {
	answerQuestion,
	endQuestion,
	parseQuestionNumber,
	requestAddition
} from '../add-requests/command.js';
import { requestReopening } from '../chat-reopenings/command.js';
import { requestChat } from '../chat-request/command.js';
import type { Allowlist } from '../link/allowlist.js';
import type { LinkCommands } from '../link/commands.js';
import { parseCommand } from './commands.js';
import { botDirectChatChecks, botDirectChats } from './schema.js';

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
			case 'encryption':
				return handleEncryption(tx, event);
			// An emote, an image, a file, a poll, a reaction, a redaction, an edit or another message is no
			// command.
			case 'emote':
			case 'image':
			case 'file':
			case 'poll':
			case 'reaction':
			case 'redaction':
			case 'edit':
			case 'other':
				return;
		}
	};
}

// The bridge bot of a bridge that is being removed takes no command and accepts no chat: it
// declines each invite, so that no chat comes after the removal queued the notices and the leaves
// of those that were there (#318).
export function makeRemovedBotEventHandler(botUserId: string): EventHandler {
	return async (tx, event) => {
		if (event.kind !== 'invite' || event.invitee !== botUserId) return;
		await enqueueHomeserverAction(tx, { kind: 'leave', roomId: event.roomId });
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
	// The invite, as the bridge reads it, does not tell whether the chat is encrypted, which its
	// creator may have set before the invite: the bot reads the room's state once it joined.
	await tx
		.insert(botDirectChatChecks)
		.values({ roomId: invite.roomId, userId: invite.sender })
		.onConflictDoNothing();
	await enqueueHomeserverAction(tx, { kind: 'join', roomId: invite.roomId });
}

// Encryption turned on in a direct chat the bot is in reaches it as an event: the chat is checked
// again, as at its invite.
async function handleEncryption(tx: DatabaseTransaction, event: EncryptionEvent): Promise<void> {
	const [chat] = await tx
		.select({ userId: botDirectChats.userId })
		.from(botDirectChats)
		.where(eq(botDirectChats.roomId, event.roomId))
		.limit(1);
	if (chat === undefined) return;
	await tx
		.insert(botDirectChatChecks)
		.values({ roomId: event.roomId, userId: chat.userId })
		.onConflictDoNothing();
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
	await enqueueHomeserverAction(tx, {
		kind: 'notice',
		roomId: message.roomId,
		notice,
		audience: { kind: 'person', matrixUserId: message.sender }
	});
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
	if (command === null) return answerNumber(tx, message);
	// Any command of the direct chat ends the question it holds, the next add included, whose own
	// question comes once its request is handled (#436).
	await endQuestion(tx, message.roomId);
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
		case 'add':
			return requestAddition(tx, context.allowlist, {
				userId: message.sender,
				roomId: message.roomId,
				eventId: message.eventId,
				argument: command.argument
			});
		case 'reopen':
			return requestReopening(tx, context.allowlist, {
				userId: message.sender,
				roomId: message.roomId,
				eventId: message.eventId,
				argument: command.argument
			});
	}
}

// A text that is no command: a number answers the last question asked in the direct chat, if one
// waits; any other text, and a number with no question to answer, is an unknown command.
async function answerNumber(tx: DatabaseTransaction, message: TextEvent): Promise<Notice | null> {
	const number = parseQuestionNumber(message.text);
	if (number === null) return { kind: 'unknownCommand' };
	const answered = await answerQuestion(tx, {
		userId: message.sender,
		roomId: message.roomId,
		eventId: message.eventId,
		number
	});
	return answered.kind === 'unasked' ? { kind: 'unknownCommand' } : answered.notice;
}

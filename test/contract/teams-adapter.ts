import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DomUtils, parseDocument } from 'htmlparser2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
	CAPABILITIES,
	isSameTenant,
	type AdapterResult,
	type ChatActivity,
	type ChatMember,
	type ChatMembers,
	type Connection,
	type LinkAccess,
	type LinkedAccount,
	type ListedMessage,
	type Period,
	type ResolvedIdentity,
	type ServedFile,
	type SubscriptionRequest,
	type TeamsAdapter,
	type TeamsMessage,
	type TeamsUser,
	type TeamsUserType
} from '../../src/product/port.js';
import type { CallingOperation, ScriptedFault } from '../../src/product/simulator/microsoft.js';

export interface ContractAccount {
	readonly tenantId: string;
	readonly email: string;
	readonly type: TeamsUserType;
}

// A member of the guest account's tenant, whom their address names there.
export interface ContractPartner {
	readonly email: string;
	readonly teamsUserId: string;
}

// A 1:1 chat between a linked account and a Teams user without a link, who wrote one message in it
// after the system event of its creation.
export interface ContractChat {
	readonly chatId: string;
	readonly other: ChatMember;
	readonly messageId: string;
	// A text the message's body holds.
	readonly messageText: string;
	readonly systemEventId: string;
}

// A group chat with a topic between a linked account and Teams users without a link, the first of
// whom wrote one message in it.
export interface ContractGroupChat {
	readonly chatId: string;
	readonly topic: string;
	readonly others: readonly [ChatMember, ...ChatMember[]];
	readonly messageId: string;
	readonly messageText: string;
}

// What the contract suite needs from an adapter under test, and from the Microsoft it reaches.
export interface ContractTarget {
	readonly adapter: TeamsAdapter;
	// The same adapter, with a credential its app registration does not hold: another client secret,
	// or its certificate with another private key.
	readonly adapterWithWrongCredential: TeamsAdapter;
	readonly redirectUri: string;
	readonly licensed: ContractAccount;
	readonly guest: ContractAccount;
	readonly partner: ContractPartner;
	// An account whose links lack resolveIdentity and createChat, or null when the target has none.
	readonly withoutCreateChat: ContractAccount | null;
	// An account whose links lack receiveEvents, or null when the target has none.
	readonly withoutReceiveEvents: ContractAccount | null;
	// An account whose links lack listMembers, or null when the target has none.
	readonly withoutListMembers: ContractAccount | null;
	// An account whose links lack sendMessage, or null when the target has none.
	readonly withoutSendMessage: ContractAccount | null;
	// An account whose links lack addMember and removeMember, or null when the target has none.
	readonly withoutMemberChanges: ContractAccount | null;
	// An account of a tenant whose tenant admin did not consent to FILE_SCOPES, or null when the
	// target has none.
	readonly withoutFileConsent: ContractAccount | null;
	// An account of a tenant whose tenant admin did not consent to PHOTO_SCOPES, or null when the
	// target has none: the Graph run's tenant consented on 2026-12-14.
	readonly withoutPhotoConsent: ContractAccount | null;
	// An account of a tenant whose tenant admin did not consent to EDIT_SCOPES, or null when the
	// target has none.
	readonly withoutEditConsent: ContractAccount | null;
	// Where the access that edits and deletes the guest account's messages comes from: 'refresh' for
	// a target where a link refreshes it, as the bridge does, once its tenant consented to
	// Chat.ReadWrite; an access token of the guest account that carries that permission, which a run
	// against Graph is given by a person right before it, as it expires within the hour; or null for a
	// target with neither, whose cases that edit and delete skip.
	readonly editAccess: 'refresh' | { readonly accessToken: string } | null;
	// A Teams user of the guest account's tenant with a profile photo, and the photo's type, or null
	// when the target has none.
	readonly photographed: ContractPhotographed | null;
	// A Teams user of the guest account's tenant without a profile photo, or null when the target
	// knows none.
	readonly withoutPhoto: TeamsUser | null;
	// A partner of a tenant other than the guest account's and the licensed account's, whom their
	// links may name in a chat, or null when the target has none: a run against Graph has one once it
	// has an account of a second tenant (Lot 4).
	readonly partnerOfAnotherTenant: TeamsUser | null;
	// A member account whose sessions a test revokes, as its tenant admin would, or null for a target
	// that cannot: in a Graph run, the tenant admin revokes them by hand. A member's, since Microsoft
	// revokes a guest account's refresh tokens in its home tenant only.
	readonly revocable: RevocableAccount | null;
	// Scripts the faults the next calls of an operation meet on their way to Microsoft, or null for a
	// target that cannot: Graph throttles and fails when it does, not when a test asks.
	readonly scriptFaults:
		((operation: CallingOperation, faults: readonly ScriptedFault[]) => void) | null;
	// A receiver that answers the validation requests of change notification subscriptions.
	readonly notificationUrl: string;
	readonly lifecycleNotificationUrl: string;
	// A URL that fails every validation request.
	readonly refusingUrl: string;
	// Signs in as the given address on the page the URL opens, and returns where that page sends
	// the browser: the redirect URI, with the authorization code and the state.
	signIn(url: string, email: string): Promise<URL>;
	// Graph gives an in-tenant guest account another role in a chat than a member account.
	makeOneOnOneChat(account: LinkedAccount, type: TeamsUserType): Promise<ContractChat>;
	// A group chat with the topic between the account, a Teams user of its tenant and one of another
	// tenant, opened by someone other than the adapter under test; null for a target that cannot open
	// one: the Graph run's writer opens none.
	readonly makeGroupChat:
		((account: LinkedAccount, topic: string) => Promise<ContractGroupChat>) | null;
	// A member of the group chat gives it the topic, or takes the topic away for null, as in Teams;
	// null for a target that cannot. Update chat asks Chat.ReadWrite (updated 2025-07-23, read
	// 2026-12-24), which the sign-in's scopes lack: a run against Graph has it once it is given the
	// access token of a member of its chats that carries that permission.
	readonly changeTopic: ((chatId: string, topic: string | null) => Promise<void>) | null;
	// The chat's Teams user without a link writes again; the new message's id.
	postAnotherMessage(chat: ContractChat): Promise<string>;
	// The chat's Teams user without a link writes a message with the image pasted in it, which Teams
	// hosts, shown at the image's size; the new message's id.
	postImageMessage(chat: ContractChat, image: ContractImage): Promise<string>;
	// The chat's Teams user without a link writes a message with the file attached, which Teams keeps
	// in their OneDrive and shares with the chat's members; the new message's id. Null for a target
	// that cannot: a message Graph sends attaches a file already in a drive, which the run's writer
	// cannot put there with the sign-in's scopes.
	readonly postFileMessage: ((chat: ContractChat, file: ContractFile) => Promise<string>) | null;
	// The chat's Teams user without a link replies with a quote of each of the messages; the reply's
	// id.
	postReply(chat: ContractChat, quotedMessageIds: readonly string[], text: string): Promise<string>;
	// The chat's Teams user without a link reacts to the message with the emoji.
	addReaction(chat: ContractChat, messageId: string, reactionType: string): Promise<void>;
	close(): Promise<void>;
}

export interface ContractImage {
	readonly bytes: Uint8Array;
	readonly contentType: string;
	readonly width: number;
	readonly height: number;
}

export interface ContractPhotographed {
	readonly user: TeamsUser;
	readonly contentType: string;
}

// A PNG of one transparent pixel, shown at 2 by 3 pixels.
export const CONTRACT_IMAGE: ContractImage = {
	bytes: Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
		'base64'
	),
	contentType: 'image/png',
	width: 2,
	height: 3
};

export interface ContractFile {
	readonly name: string;
	readonly contentType: string;
	readonly bytes: Uint8Array;
}

export const CONTRACT_FILE: ContractFile = {
	name: 'Contract notes.pdf',
	contentType: 'application/pdf',
	bytes: Buffer.from('%PDF-1.4\n% The contract suite attached this file.\n%%EOF\n')
};

const HOUR_MS = 60 * 60_000;
// The run's clock is taken to be within an hour of Microsoft's: the catch-up tests list what came
// within an hour of the run's time, then bound a list with the times Microsoft gave.
const RECENT_MS = HOUR_MS;
// As many as Graph gives in one page: more than any chat of a run holds.
const LATEST_MESSAGES = 50;
// How soon Graph lists what it just took is for the run against Graph to find out: the tests wait
// up to a minute for it.
const LIST_POLL = { timeout: 60_000, interval: 2_000 };

export interface Authorization {
	readonly code: string;
	readonly codeVerifier: string;
}

export interface RevocableAccount {
	readonly account: ContractAccount;
	revokeSessions(): Promise<void>;
}

// What a sign-in needs of a target: its adapter, its redirect URI, and someone at the sign-in page.
export type ContractSignIn = Pick<ContractTarget, 'adapter' | 'redirectUri' | 'signIn'>;

// The TeamsAdapter's contract, for any adapter: CI runs it against the simulator; it runs against
// Graph by hand, with accounts of a real tenant.
export function describeTeamsAdapterContract(
	name: string,
	makeTarget: () => Promise<ContractTarget>
): void {
	describe(`the TeamsAdapter contract: ${name}`, () => {
		let target: ContractTarget | null = null;
		const links: KeptLinks = new Map();
		beforeAll(async () => {
			target = await makeTarget();
		});
		afterAll(async () => {
			await target?.close();
		});
		const current = (): ContractTarget => {
			if (target === null) throw new Error('The contract target did not start');
			return target;
		};
		const fetchLinkedAccess = (account: ContractAccount): Promise<LinkedAccess> =>
			fetchKeptAccess(current(), links, account);
		// The link's files access, refreshed as the bridge refreshes it.
		const fetchFileAccess = async (account: ContractAccount): Promise<LinkAccess> => {
			const kept = await fetchKeptLink(current(), links, account);
			const refreshed = expectSuccess(
				await current().adapter.refreshFileAccess(kept.link, kept.refreshToken)
			);
			links.set(account, { link: kept.link, refreshToken: refreshed.refreshToken });
			return refreshed.access;
		};
		// The link's photo access, refreshed as the bridge refreshes it.
		const fetchPhotoAccess = async (account: ContractAccount): Promise<LinkAccess> => {
			const kept = await fetchKeptLink(current(), links, account);
			const refreshed = expectSuccess(
				await current().adapter.refreshPhotoAccess(kept.link, kept.refreshToken)
			);
			links.set(account, { link: kept.link, refreshToken: refreshed.refreshToken });
			return refreshed.access;
		};
		// The access that edits and deletes the account's messages, or null for a target that gives none.
		const fetchEditAccess = async (account: ContractAccount): Promise<LinkAccess | null> => {
			const { editAccess } = current();
			if (editAccess === null) return null;
			const kept = await fetchKeptLink(current(), links, account);
			if (editAccess !== 'refresh') return { ...kept.link, accessToken: editAccess.accessToken };
			const refreshed = expectSuccess(
				await current().adapter.refreshEditAccess(kept.link, kept.refreshToken)
			);
			links.set(account, { link: kept.link, refreshToken: refreshed.refreshToken });
			return refreshed.access;
		};
		// The chat's latest messages, as the access lists them.
		const fetchRecentMessages = async (
			access: LinkAccess,
			chatId: string
		): Promise<readonly TeamsMessage[]> =>
			expectSuccess(
				await current().adapter.listRecentMessages(
					access,
					chatId,
					new Date(Date.now() + RECENT_MS),
					LATEST_MESSAGES
				)
			);
		const fetchPerson = async (account: ContractAccount): Promise<ContractPerson> => {
			const { link } = await fetchKeptLink(current(), links, account);
			return { ...link, type: account.type };
		};
		// The account that opens or changes a chat, as the person it is there, with its access.
		const fetchCreator = async (account: ContractAccount): Promise<CreatorAccess> => {
			const { link, access } = await fetchLinkedAccess(account);
			return { link, creator: { ...link, type: account.type }, access };
		};
		// A member of the guest account's tenant, whom no link stands for.
		const makePartnerPerson = (): ContractPerson => ({
			tenantId: current().guest.tenantId,
			teamsUserId: current().partner.teamsUserId,
			type: 'Member'
		});
		const fetchChatIds = async (access: LinkAccess): Promise<string[]> =>
			expectSuccess(
				await current().adapter.listChatsSince(access, new Date(Date.now() - RECENT_MS))
			).map(({ chatId }) => chatId);
		const fetchMemberCount = async (access: LinkAccess, chatId: string): Promise<number> =>
			expectSuccess(await current().adapter.listMembers(access, chatId)).members.length;
		const openGroupChat = async (
			access: LinkAccess,
			accountType: TeamsUserType,
			people: readonly ContractPerson[]
		): Promise<string> =>
			expectSuccess(
				await current().adapter.createGroupChat(access, accountType, people.map(toIdentity))
			).chatId;
		const fetchMemberChangeIds = async (access: LinkAccess, chatId: string): Promise<string[]> =>
			(await fetchRecentMessages(access, chatId))
				.filter(({ isSystemEvent, isMemberChange }) => isSystemEvent && isMemberChange)
				.map(({ id }) => id);
		// The chat's creation reports its members added: once Microsoft lists that event, the events
		// that come after it are the changes made since.
		const fetchSettledMemberChangeIds = async (
			access: LinkAccess,
			chatId: string
		): Promise<string[]> => {
			await expect
				.poll(async () => (await fetchMemberChangeIds(access, chatId)).length, LIST_POLL)
				.toBeGreaterThan(0);
			return fetchMemberChangeIds(access, chatId);
		};
		const expectMemberChangeSince = async (
			access: LinkAccess,
			chatId: string,
			known: readonly string[]
		): Promise<void> => {
			await expect
				.poll(
					async () =>
						(await fetchMemberChangeIds(access, chatId)).some((id) => !known.includes(id)),
					LIST_POLL
				)
				.toBe(true);
		};

		const fetchTopicChangeIds = async (access: LinkAccess, chatId: string): Promise<string[]> =>
			(await fetchRecentMessages(access, chatId))
				.filter(({ isSystemEvent, isTopicChange }) => isSystemEvent && isTopicChange)
				.map(({ id }) => id);
		// Once Microsoft lists a change of topic that the ids given do not hold, the chat's changes.
		const waitForTopicChange = async (
			access: LinkAccess,
			chatId: string,
			known: readonly string[]
		): Promise<string[]> => {
			await expect
				.poll(async () => (await fetchTopicChangeIds(access, chatId)).length, LIST_POLL)
				.toBeGreaterThan(known.length);
			return fetchTopicChangeIds(access, chatId);
		};

		it('connects a licensed account, and reads its id, tenant, type and email address', async () => {
			const { adapter, licensed } = current();
			const connection = expectSuccess(
				await connect(adapter, current(), licensed, await authorize(current(), licensed))
			);

			expect(connection.account).toEqual({
				id: expect.any(String),
				tenantId: licensed.tenantId,
				type: 'Member',
				email: licensed.email
			});
			expect(connection.refreshToken).not.toBe('');
		});

		it('connects a guest account, in the tenant that invited it, with the address it was invited with', async () => {
			const { adapter, guest } = current();
			const connection = expectSuccess(
				await connect(adapter, current(), guest, await authorize(current(), guest))
			);

			expect(connection.account).toEqual({
				id: expect.any(String),
				tenantId: guest.tenantId,
				type: 'Guest',
				email: guest.email
			});
		});

		it('refuses a code redeemed twice', async () => {
			const { adapter, licensed } = current();
			const authorization = await authorize(current(), licensed);

			expect((await connect(adapter, current(), licensed, authorization)).ok).toBe(true);
			expect(await connect(adapter, current(), licensed, authorization)).toEqual({
				ok: false,
				failure: 'REFUSED'
			});
		});

		it('refuses a code with a verifier other than the one its challenge came from', async () => {
			const { adapter, licensed } = current();
			const authorization = await authorize(current(), licensed);
			const otherVerifier = randomBytes(32).toString('base64url');

			expect(
				await connect(adapter, current(), licensed, {
					...authorization,
					codeVerifier: otherVerifier
				})
			).toEqual({ ok: false, failure: 'REFUSED' });
		});

		it('answers CREDENTIALS_REJECTED to a client whose credential its app registration does not hold', async () => {
			const { adapterWithWrongCredential, licensed } = current();
			const authorization = await authorize(current(), licensed);

			expect(await connect(adapterWithWrongCredential, current(), licensed, authorization)).toEqual(
				{
					ok: false,
					failure: 'CREDENTIALS_REJECTED'
				}
			);
		});

		it('lists, for a link, only capabilities of the port', async () => {
			const { adapter, guest } = current();
			const { link } = await fetchLinkedAccess(guest);
			const capabilities = expectSuccess(await adapter.listCapabilities(link));

			expect(capabilities.filter((capability) => !isKnownCapability(capability))).toEqual([]);
		});

		it('passes its health check', async () => {
			expect(await current().adapter.isHealthy()).toBe(true);
		});

		it("reads the address the link's account carries, which it signed in with", async () => {
			const { adapter, guest, licensed } = current();
			for (const account of [guest, licensed]) {
				const { access } = await fetchLinkedAccess(account);

				const read = expectSuccess(await adapter.readAccountEmail(access));

				// The outcome alone: a failure's report would print the account's address.
				expect(read.email.toLowerCase() === account.email.toLowerCase()).toBe(true);
			}
		});

		it('refreshes the access of a link, with a refresh token that replaces the one it used', async () => {
			const { adapter, guest } = current();
			const connection = expectSuccess(
				await connect(adapter, current(), guest, await authorize(current(), guest))
			);
			const refreshed = expectSuccess(
				await adapter.refreshAccess(toLink(connection), connection.refreshToken)
			);

			expect(refreshed.access).toEqual({
				tenantId: guest.tenantId,
				teamsUserId: connection.account.id,
				accessToken: expect.any(String)
			});
			expect(refreshed.refreshToken).not.toBe('');
			expect(refreshed.refreshToken).not.toBe(connection.refreshToken);
		});

		it('answers SIGN_IN_REQUIRED to refresh the access of a link whose sessions its tenant admin revoked, and REFUSED to refresh its files and photo accesses', async (context) => {
			const { adapter, revocable } = current();
			if (revocable === null) return context.skip('The target cannot revoke sessions');
			const { account } = revocable;
			const connection = expectSuccess(
				await connect(adapter, current(), account, await authorize(current(), account))
			);
			await revocable.revokeSessions();
			const link = toLink(connection);

			const refreshes = [
				await adapter.refreshAccess(link, connection.refreshToken),
				await adapter.refreshFileAccess(link, connection.refreshToken),
				await adapter.refreshPhotoAccess(link, connection.refreshToken)
			];

			expect(refreshes.map((result) => (result.ok ? 'refreshed' : result.failure))).toEqual([
				'SIGN_IN_REQUIRED',
				'REFUSED',
				'REFUSED'
			]);
		});

		it("answers CREDENTIALS_REJECTED to refresh a link's accesses for a client whose credential its app registration does not hold", async () => {
			const { adapterWithWrongCredential } = current();
			const kept = await fetchKeptLink(current(), links, current().guest);

			const refreshes = [
				await adapterWithWrongCredential.refreshAccess(kept.link, kept.refreshToken),
				await adapterWithWrongCredential.refreshFileAccess(kept.link, kept.refreshToken),
				await adapterWithWrongCredential.refreshPhotoAccess(kept.link, kept.refreshToken)
			];

			expect(refreshes.map((result) => (result.ok ? 'refreshed' : result.failure))).toEqual([
				'CREDENTIALS_REJECTED',
				'CREDENTIALS_REJECTED',
				'CREDENTIALS_REJECTED'
			]);
		});

		it("refreshes the files access of a link whose tenant consented to Files.Read.All, with a refresh token that replaces the one it used and still refreshes the link's access", async () => {
			const { adapter, guest } = current();
			const kept = await fetchKeptLink(current(), links, guest);

			const refreshed = expectSuccess(
				await adapter.refreshFileAccess(kept.link, kept.refreshToken)
			);
			links.set(guest, { link: kept.link, refreshToken: refreshed.refreshToken });

			expect(refreshed.access).toEqual({ ...kept.link, accessToken: expect.any(String) });
			expect(refreshed.refreshToken).not.toBe(kept.refreshToken);
			expect((await fetchLinkedAccess(guest)).link).toEqual(kept.link);
		});

		it("refreshes the photo access of a link whose tenant consented to User.ReadBasic.All, with a refresh token that replaces the one it used and still refreshes the link's access", async () => {
			const { adapter, guest } = current();
			const kept = await fetchKeptLink(current(), links, guest);

			const refreshed = expectSuccess(
				await adapter.refreshPhotoAccess(kept.link, kept.refreshToken)
			);
			links.set(guest, { link: kept.link, refreshToken: refreshed.refreshToken });

			expect(refreshed.access).toEqual({ ...kept.link, accessToken: expect.any(String) });
			expect(refreshed.refreshToken).not.toBe(kept.refreshToken);
			expect((await fetchLinkedAccess(guest)).link).toEqual(kept.link);
		});

		it('subscribes to the chat messages of a link, renews the subscription, then deletes it', async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const expiresAt = new Date(Date.now() + HOUR_MS);
			const later = new Date(Date.now() + 2 * HOUR_MS);

			expect(expectSuccess(await adapter.listCapabilities(link))).toContain('receiveEvents');
			const created = expectSuccess(
				await adapter.createSubscription(access, makeSubscriptionRequest(current(), expiresAt))
			);
			expect(created.id).not.toBe('');
			expectAbout(created.expiresAt, expiresAt);
			const renewed = expectSuccess(await adapter.renewSubscription(access, created.id, later));
			expect(renewed.id).toBe(created.id);
			expectAbout(renewed.expiresAt, later);
			expect(await adapter.deleteSubscription(access, created.id)).toEqual({
				ok: true,
				value: null
			});
			expect(await adapter.renewSubscription(access, created.id, later)).toEqual({
				ok: false,
				failure: 'NOT_FOUND'
			});
		});

		it('refuses a subscription whose notification URL fails its validation request', async () => {
			const { adapter, guest, refusingUrl } = current();
			const { access } = await fetchLinkedAccess(guest);
			const request = makeSubscriptionRequest(current(), new Date(Date.now() + HOUR_MS));

			expect(
				await adapter.createSubscription(access, { ...request, notificationUrl: refusingUrl })
			).toEqual({ ok: false, failure: 'REFUSED' });
		});

		it('answers QUOTA_REACHED to a subscription Teams forbids, as past a quota of subscriptions', async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { access } = await fetchLinkedAccess(guest);
			scriptFaults('createSubscription', [{ kind: 'forbidden' }]);

			expect(
				await adapter.createSubscription(
					access,
					makeSubscriptionRequest(current(), new Date(Date.now() + HOUR_MS))
				)
			).toEqual({ ok: false, failure: 'QUOTA_REACHED', isForbidden: true });
		});

		it('answers REFUSED to a renewal Teams forbids: a quota refuses creations only', async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { access } = await fetchLinkedAccess(guest);
			const later = new Date(Date.now() + 2 * HOUR_MS);
			const created = expectSuccess(
				await adapter.createSubscription(
					access,
					makeSubscriptionRequest(current(), new Date(Date.now() + HOUR_MS))
				)
			);
			scriptFaults('renewSubscription', [{ kind: 'forbidden' }]);

			expect(await adapter.renewSubscription(access, created.id, later)).toEqual({
				ok: false,
				failure: 'REFUSED',
				isForbidden: true
			});
			expectSuccess(await adapter.deleteSubscription(access, created.id));
		});

		it('reads the message a Teams user wrote in a 1:1, with its sender and its body, and tells a system event apart', async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);

			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, chat.messageId));
			const event = expectSuccess(
				await adapter.readMessage(access, chat.chatId, chat.systemEventId)
			);

			expect(message).toMatchObject({
				id: chat.messageId,
				chatId: chat.chatId,
				sender: { tenantId: chat.other.tenantId, teamsUserId: chat.other.teamsUserId },
				isSystemEvent: false,
				body: { contentType: 'html' }
			});
			expect(message.body.content).toContain(chat.messageText);
			expect(message.images).toEqual([]);
			expect(message.quotedMessageIds).toEqual([]);
			// A chat's creation adds its members: the feasibility study's run saw a
			// membersAddedEventMessageDetail then (§8.4), which a run against Graph checks again.
			expect(event).toMatchObject({
				chatId: chat.chatId,
				sender: null,
				isSystemEvent: true,
				isMemberChange: true
			});
			expect(await adapter.readMessage(access, chat.chatId, `${chat.messageId}0`)).toEqual({
				ok: false,
				failure: 'NOT_FOUND'
			});
		});

		it('reads the messages a reply of a Teams user quotes, in order, with its text', async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const otherId = await current().postAnotherMessage(chat);
			const text = `A reply from ${randomBytes(8).toString('hex')}`;
			const replyId = await current().postReply(chat, [otherId, chat.messageId], text);

			const reply = expectSuccess(await adapter.readMessage(access, chat.chatId, replyId));

			expect(reply.quotedMessageIds).toEqual([otherId, chat.messageId]);
			expect(reply.body.content).toContain(text);
		});

		it('reads the reactions a Teams user set on a message, with their type, who set them and when', async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const before = Date.now() - RECENT_MS;

			await current().addReaction(chat, chat.messageId, '👍');
			await expect
				.poll(
					async () => expectSuccess(await adapter.readMessage(access, chat.chatId, chat.messageId)),
					LIST_POLL
				)
				.toMatchObject({ reactions: [{ reactionType: '👍' }] });
			const read = expectSuccess(await adapter.readMessage(access, chat.chatId, chat.messageId));
			expect(read.reactions).toEqual([
				{
					reactionType: '👍',
					user: { tenantId: chat.other.tenantId, teamsUserId: chat.other.teamsUserId },
					createdAt: expect.any(Date)
				}
			]);
			expect(read.reactions[0]?.createdAt.getTime()).toBeGreaterThan(before);
		});

		it("sets the link's account's reaction on a message of a 1:1 chat, then takes it back", async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const readReactions = async (): Promise<TeamsMessage['reactions']> =>
				expectSuccess(await adapter.readMessage(access, chat.chatId, chat.messageId)).reactions;

			expect(await adapter.setReaction(access, chat.chatId, chat.messageId, '👍')).toEqual({
				ok: true,
				value: null
			});
			await expect.poll(readReactions, LIST_POLL).toMatchObject([{ reactionType: '👍' }]);
			expect((await readReactions())[0]?.user).toEqual(link);

			expect(await adapter.unsetReaction(access, chat.chatId, chat.messageId, '👍')).toEqual({
				ok: true,
				value: null
			});
			await expect.poll(readReactions, LIST_POLL).toEqual([]);
		});

		it('reads an image a Teams user pasted in a message: its id and size from the message, then its bytes and type', async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const messageId = await current().postImageMessage(chat, CONTRACT_IMAGE);

			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, messageId));
			const [image, ...others] = message.images;
			if (image === undefined) throw new Error('The message holds no image');
			const content = expectSuccess(
				await adapter.readImage(access, chat.chatId, messageId, image.id)
			);

			expect(others).toEqual([]);
			expect(image).toEqual({
				id: expect.any(String),
				key: expect.any(String),
				width: CONTRACT_IMAGE.width,
				height: CONTRACT_IMAGE.height
			});
			expect(content.contentType).toBe(CONTRACT_IMAGE.contentType);
			expect(Buffer.from(content.bytes).equals(Buffer.from(CONTRACT_IMAGE.bytes))).toBe(true);
			expect(await adapter.readImage(access, chat.chatId, messageId, `${image.id}0`)).toMatchObject(
				{
					ok: false
				}
			);
		});

		it('reads a file a Teams user attached to a message: its id and name from the message, then its bytes and type with the files access, up to the size it is given', async (context) => {
			const { adapter, guest, postFileMessage } = current();
			if (postFileMessage === null) return context.skip('The target cannot attach a file');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const messageId = await postFileMessage(chat, CONTRACT_FILE);

			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, messageId));
			const [file, ...others] = message.files;
			if (file === undefined) throw new Error('The message attaches no file');
			const content = expectSuccess(
				await adapter.readFile(await fetchFileAccess(guest), file, CONTRACT_FILE.bytes.byteLength)
			);

			expect(others).toEqual([]);
			expect(message.images).toEqual([]);
			expect(file).toEqual({
				id: expect.any(String),
				name: CONTRACT_FILE.name,
				location: expect.any(String)
			});
			expect(content.contentType).toBe(CONTRACT_FILE.contentType);
			expect(Buffer.from(content.bytes).equals(Buffer.from(CONTRACT_FILE.bytes))).toBe(true);
			expect(content.creatorId).toBe(chat.other.teamsUserId);
		});

		it('finds a file attached to a message with the access of an account that opens it, and refuses one whose location names nothing', async (context) => {
			const { adapter, guest, postFileMessage } = current();
			if (postFileMessage === null) return context.skip('The target cannot attach a file');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const messageId = await postFileMessage(chat, CONTRACT_FILE);
			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, messageId));
			const [file] = message.files;
			if (file === undefined) throw new Error('The message attaches no file');
			const fileAccess = await fetchFileAccess(guest);

			expect(await adapter.findFile(fileAccess, file)).toEqual({ ok: true, value: null });
			expect(
				await adapter.findFile(fileAccess, { ...file, location: `${file.location}.absent` })
			).toMatchObject({ ok: false });
		});

		it('answers UNSUPPORTED to read an attached file larger than the size it is given', async (context) => {
			const { adapter, guest, postFileMessage } = current();
			if (postFileMessage === null) return context.skip('The target cannot attach a file');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const messageId = await postFileMessage(chat, CONTRACT_FILE);

			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, messageId));
			const [file] = message.files;
			if (file === undefined) throw new Error('The message attaches no file');
			const read = await adapter.readFile(
				await fetchFileAccess(guest),
				file,
				CONTRACT_FILE.bytes.byteLength - 1
			);

			// The outcome alone: a failure's report would print the bytes of a file read whole.
			expect(read.ok ? `read ${read.value.bytes.byteLength} bytes` : read.failure).toBe(
				'UNSUPPORTED'
			);
		});

		it("reads the profile photo of a Teams user of the guest account's tenant with the photo access: its bytes and type", async (context) => {
			const { adapter, guest, photographed } = current();
			if (photographed === null) return context.skip('The target has no Teams user with a photo');

			const photo = expectSuccess(
				await adapter.readUserPhoto(await fetchPhotoAccess(guest), photographed.user)
			);

			expect(photo.contentType).toBe(photographed.contentType);
			expect(photo.bytes.byteLength).toBeGreaterThan(0);
		});

		it('answers NOT_FOUND to read the profile photo of a Teams user without one', async (context) => {
			const { adapter, guest, withoutPhoto } = current();
			if (withoutPhoto === null)
				return context.skip('The target knows no Teams user without a photo');

			const read = await adapter.readUserPhoto(await fetchPhotoAccess(guest), withoutPhoto);

			// The outcome alone: a failure's report would print the bytes of a photo read.
			expect(read.ok ? `read ${read.value.bytes.byteLength} bytes` : read.failure).toBe(
				'NOT_FOUND'
			);
		});

		it("lists the members of a 1:1 chat, with their tenant, display name, address and roles, and the chat's type", async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);

			const listed = expectSuccess(await adapter.listMembers(access, chat.chatId));

			expect(expectSuccess(await adapter.listCapabilities(link))).toContain('listMembers');
			expect(listed.chatType).toBe('oneOnOne');
			// Get chat's example gives a 1:1 a null topic (updated 2026-06-19, read 2026-12-12).
			expect(listed.topic).toBeNull();
			expect(listed.members).toHaveLength(2);
			expect(listed.members).toContainEqual(chat.other);
			// "if the member is an in-tenant guest, the roles property contains guest"
			// (conversationMember, updated 2024-12-23, read 2026-12-06).
			expect(listed.members).toContainEqual({
				...link,
				displayName: expect.any(String),
				email: expect.any(String),
				roles: ['guest']
			});
		});

		it("lists the members of a group chat, each with their own tenant, and the chat's type and topic", async (context) => {
			const { adapter, guest, makeGroupChat } = current();
			if (makeGroupChat === null) return context.skip('The target cannot open a group chat');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await makeGroupChat(link, `Contract ${randomUUID()}`);

			const listed = expectSuccess(await adapter.listMembers(access, chat.chatId));

			expect(listed.chatType).toBe('group');
			expect(listed.topic).toBe(chat.topic);
			expect(listed.members).toHaveLength(chat.others.length + 1);
			for (const other of chat.others) expect(listed.members).toContainEqual(other);
			expect(listed.members).toContainEqual(expect.objectContaining(link));
			expect(new Set(chat.others.map(({ tenantId }) => tenantId)).size).toBe(2);
		});

		it('reads the message a Teams user wrote in a group chat, with its sender and its body', async (context) => {
			const { adapter, guest, makeGroupChat } = current();
			if (makeGroupChat === null) return context.skip('The target cannot open a group chat');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await makeGroupChat(link, `Contract ${randomUUID()}`);
			const [writer] = chat.others;

			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, chat.messageId));

			expect(message).toMatchObject({
				id: chat.messageId,
				chatId: chat.chatId,
				sender: { tenantId: writer.tenantId, teamsUserId: writer.teamsUserId },
				isSystemEvent: false
			});
			expect(message.body.content).toContain(chat.messageText);
		});

		it("lists a link's group chat among its chats", async (context) => {
			const { adapter, guest, makeGroupChat } = current();
			if (makeGroupChat === null) return context.skip('The target cannot open a group chat');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await makeGroupChat(link, `Contract ${randomUUID()}`);
			const recent = new Date(Date.now() - RECENT_MS);

			await expect
				.poll(
					async () =>
						expectSuccess(await adapter.listChatsSince(access, recent)).some(
							({ chatId }) => chatId === chat.chatId
						),
					LIST_POLL
				)
				.toBe(true);
		});

		it('lists the chats of a link whose last message came after a date, newest first', async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const fetchChats = async (since: Date): Promise<readonly ChatActivity[]> =>
				expectSuccess(await adapter.listChatsSince(access, since));
			const findChat = async (since: Date): Promise<ChatActivity | null> =>
				(await fetchChats(since)).find(({ chatId }) => chatId === chat.chatId) ?? null;
			const recent = new Date(Date.now() - RECENT_MS);

			await expect.poll(() => findChat(recent), LIST_POLL).not.toBeNull();
			const listed = await fetchChats(recent);
			const lastMessageAt = listed.find(({ chatId }) => chatId === chat.chatId)?.lastMessageAt;
			if (!lastMessageAt) throw new Error('The chat left the list');

			// A chat without a last message comes too, at no date.
			const times = listed.flatMap((activity) => activity.lastMessageAt?.getTime() ?? []);
			expect(times.every((time) => time > recent.getTime())).toBe(true);
			expect(times).toEqual([...times].sort((a, b) => b - a));
			expect(await findChat(new Date(lastMessageAt.getTime() - 1))).toEqual({
				chatId: chat.chatId,
				lastMessageAt
			});
			expect(await findChat(lastMessageAt)).toBeNull();
		});

		it('reads the messages of a chat modified within a period without its ends, oldest first', async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const nextMessageId = await current().postAnotherMessage(chat);
			const fetchMessages = async (period: Period): Promise<readonly ListedMessage[]> =>
				expectSuccess(await adapter.listMessagesModified(access, chat.chatId, period));
			const fetchIds = async (period: Period): Promise<string[]> =>
				(await fetchMessages(period)).map(({ id }) => id);
			const recent = {
				after: new Date(Date.now() - RECENT_MS),
				before: new Date(Date.now() + RECENT_MS)
			};

			await expect.poll(() => fetchIds(recent), LIST_POLL).toContain(nextMessageId);
			const read = await fetchMessages(recent);
			const first = expectListed(read, chat.messageId);
			const next = expectListed(read, nextMessageId);
			// A time between the two messages', from Microsoft's own times.
			const split = new Date(
				Math.floor((first.lastModifiedAt.getTime() + next.lastModifiedAt.getTime()) / 2)
			);
			const later = await fetchIds({ after: split, before: recent.before });
			const earlier = await fetchIds({
				after: recent.after,
				before: new Date(split.getTime() + 1)
			});

			expect(first).toEqual({
				id: chat.messageId,
				createdAt: expect.any(Date),
				lastModifiedAt: expect.any(Date),
				deletedAt: null
			});
			const times = read.map(({ lastModifiedAt }) => lastModifiedAt.getTime());
			expect(times).toEqual([...times].sort((a, b) => a - b));
			expect(first.lastModifiedAt.getTime()).toBeLessThan(next.lastModifiedAt.getTime());
			expect(later).toContain(nextMessageId);
			expect(later).not.toContain(chat.messageId);
			expect(earlier).toContain(chat.messageId);
			expect(earlier).not.toContain(nextMessageId);
		});

		it('reads the latest messages of a chat created before a time, newest first, at most as many as asked', async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const nextMessageId = await current().postAnotherMessage(chat);
			const fetchMessages = async (before: Date, count: number): Promise<readonly TeamsMessage[]> =>
				expectSuccess(await adapter.listRecentMessages(access, chat.chatId, before, count));
			const fetchIds = async (before: Date, count: number): Promise<string[]> =>
				(await fetchMessages(before, count)).map(({ id }) => id);
			const later = new Date(Date.now() + RECENT_MS);

			await expect.poll(() => fetchIds(later, 50), LIST_POLL).toContain(nextMessageId);
			const read = await fetchMessages(later, 50);
			const first = expectListed(read, chat.messageId);
			const next = expectListed(read, nextMessageId);
			const earlier = await fetchIds(next.createdAt, 50);

			expect(first).toMatchObject({
				chatId: chat.chatId,
				sender: { tenantId: chat.other.tenantId, teamsUserId: chat.other.teamsUserId },
				isSystemEvent: false,
				body: { contentType: 'html' }
			});
			const times = read.map(({ createdAt }) => createdAt.getTime());
			expect(times).toEqual([...times].sort((a, b) => b - a));
			expect(await fetchIds(later, 1)).toEqual([nextMessageId]);
			expect(earlier).toContain(chat.messageId);
			expect(earlier).not.toContain(nextMessageId);
		});

		it("refuses an account outside a chat the chat's messages, and does not find the chat to list its members", async () => {
			const { adapter, guest, licensed } = current();
			const { link: member } = await fetchLinkedAccess(licensed);
			const { access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(member, licensed.type);
			const period = { after: new Date(Date.now() - HOUR_MS), before: new Date() };

			// A run against Graph costs three sign-ins: it reports each answer, whatever the one before it
			// gave.
			expect
				.soft(await adapter.readMessage(access, chat.chatId, chat.messageId))
				.toEqual({ ok: false, failure: 'REFUSED', isForbidden: true });
			expect
				.soft(await adapter.listMembers(access, chat.chatId))
				.toEqual({ ok: false, failure: 'NOT_FOUND' });
			expect
				.soft(await adapter.listMessagesModified(access, chat.chatId, period))
				.toMatchObject({ ok: false, failure: 'REFUSED' });
			expect
				.soft(await adapter.listRecentMessages(access, chat.chatId, period.before, 10))
				.toMatchObject({ ok: false, failure: 'REFUSED' });
		});

		it('answers SIGN_IN_REQUIRED to a read, a send and a subscription with an access token Microsoft refuses', async () => {
			const { adapter, licensed } = current();
			const { link: member, access } = await fetchLinkedAccess(licensed);
			const chat = await current().makeOneOnOneChat(member, licensed.type);
			// A token Microsoft never issued: Graph answers 401 when the "required authentication
			// information is either missing or not valid for the resource" (Microsoft Graph error
			// responses, updated 2025-08-06, read 2026-12-13), with code InvalidAuthenticationToken in
			// the run against Graph of 2026-12-13.
			const refused = { ...access, accessToken: 'not-a-token' };
			const request = makeSubscriptionRequest(current(), new Date(Date.now() + HOUR_MS));

			expect
				.soft(await adapter.readMessage(refused, chat.chatId, chat.messageId))
				.toEqual({ ok: false, failure: 'SIGN_IN_REQUIRED' });
			expect
				.soft(await adapter.sendMessage(refused, chat.chatId, 'never sent'))
				.toEqual({ ok: false, failure: 'SIGN_IN_REQUIRED' });
			expect
				.soft(await adapter.createSubscription(refused, request))
				.toEqual({ ok: false, failure: 'SIGN_IN_REQUIRED' });
			expect
				.soft(await adapter.editMessage(refused, chat.chatId, chat.messageId, 'never sent'))
				.toEqual({ ok: false, failure: 'SIGN_IN_REQUIRED' });
			expect
				.soft(await adapter.deleteMessage(refused, chat.chatId, chat.messageId))
				.toEqual({ ok: false, failure: 'SIGN_IN_REQUIRED' });
		});

		it("refreshes the edit access of a link whose tenant consented to Chat.ReadWrite, with a refresh token that replaces the one it used and still refreshes the link's access", async (context) => {
			if (current().editAccess !== 'refresh') {
				return context.skip('The target gives no edit access by a refresh');
			}
			const { adapter, guest } = current();
			const kept = await fetchKeptLink(current(), links, guest);

			const refreshed = expectSuccess(
				await adapter.refreshEditAccess(kept.link, kept.refreshToken)
			);
			links.set(guest, { link: kept.link, refreshToken: refreshed.refreshToken });

			expect(refreshed.access).toEqual({ ...kept.link, accessToken: expect.any(String) });
			expect(refreshed.refreshToken).not.toBe(kept.refreshToken);
			expect((await fetchLinkedAccess(guest)).link).toEqual(kept.link);
		});

		it("edits the text of a message the link's account wrote in a 1:1 chat, once, which Teams then serves as HTML and edited", async (context) => {
			const { adapter, guest } = current();
			const edit = await fetchEditAccess(guest);
			if (edit === null) return context.skip('The target gives no access that edits');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const word = randomBytes(4).toString('hex');
			const sent = expectSuccess(await adapter.sendMessage(access, chat.chatId, `Avant ${word}`));

			const edited = await adapter.editMessage(
				edit,
				chat.chatId,
				sent.id,
				`Après ${word} & <b>pas du HTML</b>`
			);

			expect(edited).toEqual({ ok: true, value: null });
			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id));
			const document = parseDocument(message.body.content);
			expect(message).toMatchObject({
				id: sent.id,
				sender: link,
				body: { contentType: 'html' },
				deletedAt: null
			});
			expect(message.editedAt).toBeInstanceOf(Date);
			expect(DomUtils.textContent(document)).toContain(`Après ${word} & <b>pas du HTML</b>`);
			expect(DomUtils.getElementsByTagName('b', document)).toEqual([]);
			await expect
				.poll(
					async () => (await fetchRecentMessages(access, chat.chatId)).map(({ id }) => id),
					LIST_POLL
				)
				.toContain(sent.id);
			const copies = (await fetchRecentMessages(access, chat.chatId)).filter(({ body }) =>
				body.content.includes(word)
			);
			expect(copies.map(({ id }) => id)).toEqual([sent.id]);
		});

		it("keeps the quote of a reply the link's account wrote when it edits its text", async (context) => {
			const { adapter, guest } = current();
			const edit = await fetchEditAccess(guest);
			if (edit === null) return context.skip('The target gives no access that edits');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const word = randomBytes(4).toString('hex');
			const sent = expectSuccess(
				await adapter.sendReply(access, chat.chatId, chat.messageId, `Réponse ${word}`)
			);

			expectSuccess(
				await adapter.editMessage(edit, chat.chatId, sent.id, `Réponse modifiée ${word}`)
			);

			const reply = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id));
			expect(reply.quotedMessageIds).toEqual([chat.messageId]);
			expect(DomUtils.textContent(parseDocument(reply.body.content))).toContain(
				`Réponse modifiée ${word}`
			);
		});

		it("keeps the image of a message the link's account wrote when it edits its caption, which Graph gives another id and the same bytes, and the same key", async (context) => {
			const { adapter, guest } = current();
			const edit = await fetchEditAccess(guest);
			if (edit === null) return context.skip('The target gives no access that edits');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const word = randomBytes(4).toString('hex');
			const sent = expectSuccess(
				await adapter.sendImage(access, chat.chatId, CONTRACT_IMAGE, `Avant ${word}`)
			);
			const before = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id));

			expect(await adapter.editMessage(edit, chat.chatId, sent.id, `Après ${word}`)).toEqual({
				ok: true,
				value: null
			});

			const after = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id));
			const [image, ...others] = after.images;
			if (image === undefined) throw new Error('The edit took the image away');
			// The run of 2026-12-25 that followed R18 saw each image take another id, one more `x_` in
			// the id's decoded text, which the image's key leaves out.
			expect(image.id).not.toBe(before.images[0]?.id);
			expect(image.key).toBe(before.images[0]?.key);
			expect(others).toEqual([]);
			expect(DomUtils.textContent(parseDocument(after.body.content))).toContain(`Après ${word}`);
			// A second edit gives it another id again, and the same key.
			expectSuccess(await adapter.editMessage(edit, chat.chatId, sent.id, `Encore ${word}`));
			const [again] = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id)).images;
			if (again === undefined) throw new Error('The second edit took the image away');
			expect(again.id).not.toBe(image.id);
			expect(again.key).toBe(before.images[0]?.key);
			// The image is read with its current id, whose bytes are the ones it was sent with.
			const content = expectSuccess(
				await adapter.readImage(access, chat.chatId, sent.id, again.id)
			);
			expect(Buffer.from(content.bytes).equals(Buffer.from(CONTRACT_IMAGE.bytes))).toBe(true);
		});

		it('refuses to edit and to delete a message another member wrote, and changes nothing of it', async (context) => {
			const { adapter, guest } = current();
			const edit = await fetchEditAccess(guest);
			if (edit === null) return context.skip('The target gives no access that edits');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const refused = { ok: false, failure: 'REFUSED', isForbidden: true };

			expect(await adapter.editMessage(edit, chat.chatId, chat.messageId, 'Pas le mien')).toEqual(
				refused
			);
			expect(await adapter.deleteMessage(edit, chat.chatId, chat.messageId)).toEqual(refused);

			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, chat.messageId));
			expect(message).toMatchObject({ editedAt: null, deletedAt: null });
			expect(message.body.content).toContain(chat.messageText);
		});

		it("deletes a message the link's account wrote, which Teams then serves as deleted, leaves it so at a second deletion, and finds nothing to edit in it", async (context) => {
			const { adapter, guest } = current();
			const edit = await fetchEditAccess(guest);
			if (edit === null) return context.skip('The target gives no access that edits');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const sent = expectSuccess(
				await adapter.sendMessage(
					access,
					chat.chatId,
					`À supprimer ${randomBytes(4).toString('hex')}`
				)
			);

			expect(await adapter.deleteMessage(edit, chat.chatId, sent.id)).toEqual({
				ok: true,
				value: null
			});
			const deleted = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id));
			expect(await adapter.deleteMessage(edit, chat.chatId, sent.id)).toEqual({
				ok: true,
				value: null
			});
			expect(await adapter.editMessage(edit, chat.chatId, sent.id, 'Trop tard')).toEqual({
				ok: false,
				failure: 'NOT_FOUND'
			});

			expect(deleted.deletedAt).toBeInstanceOf(Date);
			expect(
				expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id)).deletedAt
			).toBeInstanceOf(Date);
		});

		it("lists a deleted message among those modified since its deletion, as the daily read of a portal room's chat needs", async (context) => {
			const { adapter, guest } = current();
			const edit = await fetchEditAccess(guest);
			if (edit === null) return context.skip('The target gives no access that edits');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const sent = expectSuccess(
				await adapter.sendMessage(
					access,
					chat.chatId,
					`À supprimer ${randomBytes(4).toString('hex')}`
				)
			);
			const written = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id));
			// Microsoft's own time of the message: only a deletion that moves its last modification
			// brings it into the period.
			const period = { after: written.createdAt, before: new Date(Date.now() + RECENT_MS) };

			expectSuccess(await adapter.deleteMessage(edit, chat.chatId, sent.id));

			await expect
				.poll(
					async () =>
						expectSuccess(await adapter.listMessagesModified(access, chat.chatId, period)).find(
							({ id }) => id === sent.id
						)?.deletedAt ?? null,
					LIST_POLL
				)
				.toBeInstanceOf(Date);
		});

		it('answers RATE_LIMITED, TRANSIENT and REFUSED to an edit Microsoft throttles, that never reaches it, or forbids, and TRANSIENT to one whose answer is lost, which took effect and may be made again', async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const edit = await fetchEditAccess(guest);
			if (edit === null) return context.skip('The target gives no access that edits');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const word = randomBytes(4).toString('hex');
			const sent = expectSuccess(await adapter.sendMessage(access, chat.chatId, `Avant ${word}`));
			const readText = async (): Promise<string> =>
				DomUtils.textContent(
					parseDocument(
						expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id)).body.content
					)
				);
			scriptFaults('editMessage', [
				{ kind: 'rate_limited', retryAfterSeconds: 7 },
				{ kind: 'unsent' },
				{ kind: 'forbidden' },
				{ kind: 'unanswered' }
			]);

			expect(await adapter.editMessage(edit, chat.chatId, sent.id, `Après ${word}`)).toEqual({
				ok: false,
				failure: 'RATE_LIMITED',
				retryAfterMs: 7_000
			});
			expect(await adapter.editMessage(edit, chat.chatId, sent.id, `Après ${word}`)).toEqual({
				ok: false,
				failure: 'TRANSIENT'
			});
			expect(await adapter.editMessage(edit, chat.chatId, sent.id, `Après ${word}`)).toEqual({
				ok: false,
				failure: 'REFUSED',
				isForbidden: true
			});
			expect(await readText()).toContain(`Avant ${word}`);
			expect(await adapter.editMessage(edit, chat.chatId, sent.id, `Après ${word}`)).toEqual({
				ok: false,
				failure: 'TRANSIENT'
			});
			expect(await readText()).toContain(`Après ${word}`);
			expect(await adapter.editMessage(edit, chat.chatId, sent.id, `Après ${word}`)).toMatchObject({
				ok: true
			});
		});

		it('answers TRANSIENT to a deletion whose answer is lost, which took effect, and counts a second one done', async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const edit = await fetchEditAccess(guest);
			if (edit === null) return context.skip('The target gives no access that edits');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const sent = expectSuccess(
				await adapter.sendMessage(
					access,
					chat.chatId,
					`À supprimer ${randomBytes(4).toString('hex')}`
				)
			);
			scriptFaults('deleteMessage', [{ kind: 'unanswered' }]);

			expect(await adapter.deleteMessage(edit, chat.chatId, sent.id)).toEqual({
				ok: false,
				failure: 'TRANSIENT'
			});
			expect(
				expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id)).deletedAt
			).toBeInstanceOf(Date);
			expect(await adapter.deleteMessage(edit, chat.chatId, sent.id)).toEqual({
				ok: true,
				value: null
			});
		});

		it("sends a reply in a 1:1 chat from the link's account, once, quoting the message it answers, its text as written", async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const word = randomBytes(4).toString('hex');
			const text = `Réponse ${word} & <b>pas du HTML</b>`;

			const sent = expectSuccess(
				await adapter.sendReply(access, chat.chatId, chat.messageId, text)
			);
			const reply = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id));

			expect(reply).toMatchObject({
				id: sent.id,
				chatId: chat.chatId,
				sender: link,
				isSystemEvent: false,
				quotedMessageIds: [chat.messageId]
			});
			expect(reply.body.content).toContain(`Réponse ${word} &amp; &lt;b&gt;pas du HTML&lt;/b&gt;`);
			await expect
				.poll(
					async () => (await fetchRecentMessages(access, chat.chatId)).map(({ id }) => id),
					LIST_POLL
				)
				.toContain(sent.id);
			const copies = (await fetchRecentMessages(access, chat.chatId)).filter(({ body }) =>
				body.content.includes(word)
			);
			expect(copies.map(({ id }) => id)).toEqual([sent.id]);
		});

		it("sends a text message in a 1:1 chat from the link's account, once, as plain text", async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const text = `Bonjour ${randomBytes(4).toString('hex')}\n<b>pas du HTML</b> & co`;

			const sent = expectSuccess(await adapter.sendMessage(access, chat.chatId, text));

			expect(expectSuccess(await adapter.listCapabilities(link))).toContain('sendMessage');
			expect(expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id))).toEqual({
				id: sent.id,
				chatId: chat.chatId,
				sender: link,
				isSystemEvent: false,
				isMemberChange: false,
				isTopicChange: false,
				body: { contentType: 'text', content: text },
				images: [],
				files: [],
				unshownAttachments: 0,
				quotedMessageIds: [],
				reactions: [],
				createdAt: expect.any(Date),
				deletedAt: null,
				editedAt: null
			});
			await expect
				.poll(
					async () => (await fetchRecentMessages(access, chat.chatId)).map(({ id }) => id),
					LIST_POLL
				)
				.toContain(sent.id);
			const copies = (await fetchRecentMessages(access, chat.chatId)).filter(
				({ body }) => body.content === text
			);
			expect(copies.map(({ id }) => id)).toEqual([sent.id]);
		});

		it("sends an image in a 1:1 chat from the link's account, after its caption, which Teams hosts", async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const caption = `Une image ${randomBytes(4).toString('hex')} & co`;

			const sent = expectSuccess(
				await adapter.sendImage(access, chat.chatId, CONTRACT_IMAGE, caption)
			);
			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id));
			const [image, ...others] = message.images;
			if (image === undefined) throw new Error('The message holds no image');
			const content = expectSuccess(
				await adapter.readImage(access, chat.chatId, sent.id, image.id)
			);

			expect(message).toMatchObject({ sender: link, body: { contentType: 'html' } });
			expect(message.body.content).toContain('Une image');
			expect(message.body.content).toContain('&amp; co');
			expect(others).toEqual([]);
			expect(content.contentType).toBe(CONTRACT_IMAGE.contentType);
			expect(Buffer.from(content.bytes).equals(Buffer.from(CONTRACT_IMAGE.bytes))).toBe(true);
		});

		it("sends a file's URL in a 1:1 chat from the link's account, after its caption: the file's name, which opens the URL, then what the bridge says of the file", async () => {
			const { adapter, guest } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const word = randomBytes(4).toString('hex');
			const file: ServedFile = {
				name: `Compte rendu ${word} <b>&</b>.pdf`,
				url: `https://bridge.example.org/files/${word}?a=1&b=2`,
				details: '2,9 Mo, disponible jusqu’au 19 décembre'
			};

			const sent = expectSuccess(
				await adapter.sendFileUrl(access, chat.chatId, file, `Le compte rendu ${word} & co`)
			);
			const message = expectSuccess(await adapter.readMessage(access, chat.chatId, sent.id));
			const document = parseDocument(message.body.content);
			const anchors = DomUtils.getElementsByTagName('a', document);
			const text = DomUtils.textContent(document);

			expect(message).toMatchObject({
				sender: link,
				body: { contentType: 'html' },
				images: [],
				files: []
			});
			expect(
				anchors.map((a) => [DomUtils.getAttributeValue(a, 'href'), DomUtils.textContent(a)])
			).toEqual([[file.url, file.name]]);
			// The caption, then the file's name, then what the bridge says of it.
			expect(text.indexOf(`Le compte rendu ${word} & co`)).toBe(0);
			expect(text.indexOf(file.name)).toBeGreaterThan(0);
			expect(text.indexOf(file.details)).toBeGreaterThan(text.indexOf(file.name));
		});

		it('does not find a chat that does not exist to send in it', async () => {
			const { access } = await fetchLinkedAccess(current().guest);

			expect(await current().adapter.sendMessage(access, makeUnknownChatId(), 'Bonjour')).toEqual({
				ok: false,
				failure: 'NOT_FOUND'
			});
		});

		it('refuses to send in a chat for an account outside it, and posts nothing', async () => {
			const { adapter, guest, licensed } = current();
			const member = await fetchLinkedAccess(licensed);
			const { access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(member.link, licensed.type);
			const text = `Bonjour ${randomBytes(4).toString('hex')}`;

			expect(await adapter.sendMessage(access, chat.chatId, text)).toMatchObject({
				ok: false,
				failure: 'REFUSED'
			});
			const posted = (await fetchRecentMessages(member.access, chat.chatId)).filter(({ body }) =>
				body.content.includes(text)
			);
			expect(posted).toEqual([]);
		});

		it('answers RATE_LIMITED to a send Microsoft throttles, with the wait it asks for when it names one, and posts nothing', async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const text = `Bonjour ${randomBytes(4).toString('hex')}`;
			scriptFaults('sendMessage', [
				{ kind: 'rate_limited', retryAfterSeconds: 7 },
				{ kind: 'rate_limited', retryAfterSeconds: null }
			]);

			expect(await adapter.sendMessage(access, chat.chatId, text)).toEqual({
				ok: false,
				failure: 'RATE_LIMITED',
				retryAfterMs: 7_000
			});
			expect(await adapter.sendMessage(access, chat.chatId, text)).toEqual({
				ok: false,
				failure: 'RATE_LIMITED'
			});
			const posted = (await fetchRecentMessages(access, chat.chatId)).filter(
				({ body }) => body.content === text
			);
			expect(posted).toEqual([]);
		});

		it('answers TRANSIENT to a send that never reaches Microsoft, which posts nothing, and sends it on the next attempt', async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const text = `Bonjour ${randomBytes(4).toString('hex')}`;
			scriptFaults('sendMessage', [{ kind: 'unsent' }]);

			expect(await adapter.sendMessage(access, chat.chatId, text)).toEqual({
				ok: false,
				failure: 'TRANSIENT'
			});
			const sent = expectSuccess(await adapter.sendMessage(access, chat.chatId, text));
			const posted = (await fetchRecentMessages(access, chat.chatId)).filter(
				({ body }) => body.content === text
			);
			expect(posted.map(({ id }) => id)).toEqual([sent.id]);
		});

		it('answers UNKNOWN to a send whose answer is lost, which reached the chat', async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const text = `Bonjour ${randomBytes(4).toString('hex')}`;
			scriptFaults('sendMessage', [{ kind: 'unanswered' }]);

			expect(await adapter.sendMessage(access, chat.chatId, text)).toEqual({
				ok: false,
				failure: 'UNKNOWN'
			});
			const posted = (await fetchRecentMessages(access, chat.chatId)).filter(
				({ body }) => body.content === text
			);
			expect(posted).toHaveLength(1);
		});

		it('answers RATE_LIMITED to a read Microsoft throttles, and TRANSIENT to one that never reaches it or whose answer is lost', async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const readMessage = (): Promise<AdapterResult<unknown>> =>
				adapter.readMessage(access, chat.chatId, chat.messageId);
			scriptFaults('readMessage', [
				{ kind: 'rate_limited', retryAfterSeconds: 2 },
				{ kind: 'unsent' },
				{ kind: 'unanswered' }
			]);

			expect(await readMessage()).toEqual({
				ok: false,
				failure: 'RATE_LIMITED',
				retryAfterMs: 2_000
			});
			expect(await readMessage()).toEqual({ ok: false, failure: 'TRANSIENT' });
			expect(await readMessage()).toEqual({ ok: false, failure: 'TRANSIENT' });
			expect(expectSuccess(await readMessage())).toMatchObject({ id: chat.messageId });
		});

		it('answers TRANSIENT to a 1:1 creation whose answer is lost, and gives the same chat on each later attempt', async (context) => {
			const { adapter, guest, partner, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { link, access } = await fetchLinkedAccess(guest);
			const resolved = expectSuccess(await adapter.resolveIdentity(link, partner.email));
			scriptFaults('createChat', [{ kind: 'unanswered' }]);

			expect(await adapter.createChat(access, guest.type, resolved)).toEqual({
				ok: false,
				failure: 'TRANSIENT'
			});
			const opened = expectSuccess(await adapter.createChat(access, guest.type, resolved));
			expect(expectSuccess(await adapter.createChat(access, guest.type, resolved))).toEqual(opened);
		});

		it("opens a 1:1 with a partner their address names in the guest account's tenant, gives the guest account the role guest, and gives the same chat back", async () => {
			const { adapter, guest, partner } = current();
			const { link, access } = await fetchLinkedAccess(guest);

			const resolved = expectSuccess(await adapter.resolveIdentity(link, partner.email));
			const opened = expectSuccess(await adapter.createChat(access, guest.type, resolved));
			const again = expectSuccess(await adapter.createChat(access, guest.type, resolved));

			expect(expectSuccess(await adapter.listCapabilities(link))).toEqual(
				expect.arrayContaining(['resolveIdentity', 'createChat'])
			);
			expect(resolved).toEqual({
				tenantId: link.tenantId,
				userReference: partner.email,
				type: 'Member',
				isVerified: false
			});
			expect(again).toEqual(opened);
			const listed = expectSuccess(await adapter.listMembers(access, opened.chatId));
			expect(listed.chatType).toBe('oneOnOne');
			expect(listed.members).toHaveLength(2);
			expect(listed.members).toContainEqual(expect.objectContaining({ ...link, roles: ['guest'] }));
			expect(listed.members).toContainEqual(
				expect.objectContaining({
					tenantId: link.tenantId,
					teamsUserId: partner.teamsUserId,
					roles: ['owner']
				})
			);
		});

		it('opens the same 1:1 with a partner named by their Teams user id as by their address', async () => {
			const { adapter, guest, partner } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const byAddress = expectSuccess(await adapter.resolveIdentity(link, partner.email));
			const byId: ResolvedIdentity = {
				tenantId: link.tenantId,
				userReference: partner.teamsUserId,
				type: 'Member',
				isVerified: true
			};

			const opened = expectSuccess(await adapter.createChat(access, guest.type, byId));

			expect(opened).toEqual(
				expectSuccess(await adapter.createChat(access, guest.type, byAddress))
			);
		});

		it('gives back the 1:1 the other member opened, to the account that opens it by their address', async () => {
			const { adapter, licensed } = current();
			const { link, access } = await fetchLinkedAccess(licensed);
			const chat = await current().makeOneOnOneChat(link, licensed.type);
			const { email } = chat.other;
			if (email === null) throw new Error("The chat's other member has no address");

			const resolved = expectSuccess(await adapter.resolveIdentity(link, email));
			const opened = expectSuccess(await adapter.createChat(access, licensed.type, resolved));

			expect(opened).toEqual({ chatId: chat.chatId });
		});

		it('does not find a partner whom their address does not name in the tenant, to open a 1:1 with', async () => {
			const { adapter, guest, partner } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const domain = partner.email.slice(partner.email.indexOf('@'));
			const unknown = `nobody-${randomBytes(4).toString('hex')}${domain}`;

			const resolved = expectSuccess(await adapter.resolveIdentity(link, unknown));

			expect(await adapter.createChat(access, guest.type, resolved)).toEqual({
				ok: false,
				failure: 'NOT_FOUND'
			});
		});

		it("answers UNSUPPORTED to a 1:1's creation Teams forbids the account", async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { access } = await fetchLinkedAccess(guest);
			scriptFaults('createChat', [{ kind: 'forbidden' }]);

			expect(await adapter.createChat(access, guest.type, toIdentity(makePartnerPerson()))).toEqual(
				{ ok: false, failure: 'UNSUPPORTED', isForbidden: true }
			);
		});

		it('opens a group chat from the guest account with a partner of its tenant and the licensed account, and lists each member with the role Create chat gives', async () => {
			const { adapter, guest, licensed } = current();
			const { link, creator, access } = await fetchCreator(guest);
			const partnerPerson = makePartnerPerson();
			const people = [partnerPerson, await fetchPerson(licensed)];

			const opened = expectSuccess(
				await adapter.createGroupChat(access, guest.type, people.map(toIdentity))
			);

			const listed = expectSuccess(await adapter.listMembers(access, opened.chatId));
			expectGroupMembers(listed, creator, people);
			// "In-tenant guest users must be assigned the guest role" (Create chat, updated 2025-12-03,
			// read 2026-12-24): the guest account is one in its own tenant.
			expect(listed.members).toContainEqual(expect.objectContaining({ ...link, roles: ['guest'] }));
			expect(listed.members).toContainEqual(
				expect.objectContaining({
					tenantId: partnerPerson.tenantId,
					teamsUserId: partnerPerson.teamsUserId,
					roles: ['owner']
				})
			);
		});

		it('opens a group chat from the licensed account with a partner and the guest account, and lists each member with the role Create chat gives', async () => {
			const { adapter, guest, licensed } = current();
			const { link, creator, access } = await fetchCreator(licensed);
			const people = [makePartnerPerson(), await fetchPerson(guest)];

			const opened = expectSuccess(
				await adapter.createGroupChat(access, licensed.type, people.map(toIdentity))
			);

			const listed = expectSuccess(await adapter.listMembers(access, opened.chatId));
			expect(listed.topic).toBeNull();
			expectGroupMembers(listed, creator, people);
			expect(listed.members).toContainEqual(expect.objectContaining({ ...link, roles: ['owner'] }));
		});

		for (const accountName of ['guest', 'licensed'] as const) {
			it(`opens a group chat from the ${accountName} account with a partner of another tenant, whom it names with their tenant, and who takes the role owner`, async (context) => {
				const { adapter, partnerOfAnotherTenant, [accountName]: account } = current();
				if (partnerOfAnotherTenant === null) {
					return context.skip('The target has no partner of another tenant');
				}
				const { creator, access } = await fetchCreator(account);
				const people: ContractPerson[] = [
					makePartnerPerson(),
					{ ...partnerOfAnotherTenant, type: 'Member' }
				];

				const opened = expectSuccess(
					await adapter.createGroupChat(access, account.type, people.map(toIdentity))
				);

				const listed = expectSuccess(await adapter.listMembers(access, opened.chatId));
				expectGroupMembers(listed, creator, people);
				expect(listed.members).toContainEqual(
					expect.objectContaining({ ...partnerOfAnotherTenant, roles: ['owner'] })
				);
			});
		}

		it('opens another group chat at each call for the same people, where it gives back the 1:1 two people share', async () => {
			const { adapter, guest, licensed } = current();
			const { access } = await fetchLinkedAccess(guest);
			const people = [makePartnerPerson(), await fetchPerson(licensed)].map(toIdentity);

			const first = expectSuccess(await adapter.createGroupChat(access, guest.type, people));
			const second = expectSuccess(await adapter.createGroupChat(access, guest.type, people));

			expect(second.chatId).not.toBe(first.chatId);
		});

		it('does not find a person whom Teams does not know, to open a group chat with, and opens none', async () => {
			const { adapter, guest, partner } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const domain = partner.email.slice(partner.email.indexOf('@'));
			const unknown = expectSuccess(
				await adapter.resolveIdentity(link, `nobody-${randomBytes(4).toString('hex')}${domain}`)
			);
			const before = await fetchChatIds(access);

			expect(
				await adapter.createGroupChat(access, guest.type, [
					toIdentity(makePartnerPerson()),
					unknown
				])
			).toEqual({ ok: false, failure: 'NOT_FOUND' });
			expect(await fetchChatIds(access)).toEqual(before);
		});

		it('refuses a group chat of the account alone, and opens none', async () => {
			const { adapter, guest } = current();
			const { access } = await fetchLinkedAccess(guest);
			const before = await fetchChatIds(access);

			expect(await adapter.createGroupChat(access, guest.type, [])).toEqual({
				ok: false,
				failure: 'REFUSED'
			});
			expect(await fetchChatIds(access)).toEqual(before);
		});

		it("answers RATE_LIMITED, TRANSIENT and UNKNOWN to a group chat's creation Microsoft throttles, that never reaches it, and whose answer is lost, and opens a chat in the last case only", async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { access } = await fetchLinkedAccess(guest);
			const people = [toIdentity(makePartnerPerson())];
			const before = await fetchChatIds(access);
			scriptFaults('createGroupChat', [
				{ kind: 'rate_limited', retryAfterSeconds: 7 },
				{ kind: 'unsent' },
				{ kind: 'unanswered' }
			]);

			expect(await adapter.createGroupChat(access, guest.type, people)).toEqual({
				ok: false,
				failure: 'RATE_LIMITED',
				retryAfterMs: 7_000
			});
			expect(await adapter.createGroupChat(access, guest.type, people)).toEqual({
				ok: false,
				failure: 'TRANSIENT'
			});
			expect(await fetchChatIds(access)).toEqual(before);
			expect(await adapter.createGroupChat(access, guest.type, people)).toEqual({
				ok: false,
				failure: 'UNKNOWN'
			});
			const opened = (await fetchChatIds(access)).filter((chatId) => !before.includes(chatId));
			expect(opened).toHaveLength(1);
		});

		it("answers UNSUPPORTED to a group chat's creation Teams forbids the account, and opens none", async (context) => {
			const { adapter, guest, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { access } = await fetchLinkedAccess(guest);
			const before = await fetchChatIds(access);
			scriptFaults('createGroupChat', [{ kind: 'forbidden' }]);

			expect(
				await adapter.createGroupChat(access, guest.type, [toIdentity(makePartnerPerson())])
			).toEqual({ ok: false, failure: 'UNSUPPORTED', isForbidden: true });
			expect(await fetchChatIds(access)).toEqual(before);
		});

		it("adds a Teams user of the guest account's tenant to a group chat, which then lists them with the role Create chat gives, and reports the change as a system event", async () => {
			const { adapter, guest, licensed } = current();
			const { link, creator, access } = await fetchCreator(guest);
			const first = await fetchPerson(licensed);
			const added = makePartnerPerson();
			const chatId = await openGroupChat(access, guest.type, [first]);
			const known = await fetchSettledMemberChangeIds(access, chatId);

			expect(await adapter.addMember(access, chatId, toIdentity(added))).toEqual({
				ok: true,
				value: null
			});

			expect(expectSuccess(await adapter.listCapabilities(link))).toEqual(
				expect.arrayContaining(['addMember', 'removeMember'])
			);
			const listed = expectSuccess(await adapter.listMembers(access, chatId));
			expectGroupMembers(listed, creator, [first, added]);
			expect(listed.members).toContainEqual(
				expect.objectContaining({
					tenantId: added.tenantId,
					teamsUserId: added.teamsUserId,
					roles: ['owner']
				})
			);
			await expectMemberChangeSince(access, chatId, known);
		});

		it('adds a partner of another tenant to a group chat as an owner, with their tenant', async (context) => {
			const { adapter, guest, partnerOfAnotherTenant } = current();
			if (partnerOfAnotherTenant === null) {
				return context.skip('The target has no partner of another tenant');
			}
			const { creator, access } = await fetchCreator(guest);
			const partnerPerson = makePartnerPerson();
			const added: ContractPerson = { ...partnerOfAnotherTenant, type: 'Member' };
			const chatId = await openGroupChat(access, guest.type, [partnerPerson]);

			expect(await adapter.addMember(access, chatId, toIdentity(added))).toEqual({
				ok: true,
				value: null
			});

			const listed = expectSuccess(await adapter.listMembers(access, chatId));
			expectGroupMembers(listed, creator, [partnerPerson, added]);
			expect(listed.members).toContainEqual(
				expect.objectContaining({ ...partnerOfAnotherTenant, roles: ['owner'] })
			);
		});

		it('adds the guest account to a group chat the licensed account opened, with the role Create chat gives it', async () => {
			const { adapter, guest, licensed } = current();
			const { creator, access } = await fetchCreator(licensed);
			const partnerPerson = makePartnerPerson();
			const added = await fetchPerson(guest);
			const chatId = await openGroupChat(access, licensed.type, [partnerPerson]);

			expect(await adapter.addMember(access, chatId, toIdentity(added))).toEqual({
				ok: true,
				value: null
			});

			const listed = expectSuccess(await adapter.listMembers(access, chatId));
			expectGroupMembers(listed, creator, [partnerPerson, added]);
		});

		it('refuses to add a Teams user the group chat lists already, and changes nothing', async () => {
			const { adapter, guest, licensed } = current();
			const { access } = await fetchLinkedAccess(guest);
			const partnerPerson = makePartnerPerson();
			const chatId = await openGroupChat(access, guest.type, [
				partnerPerson,
				await fetchPerson(licensed)
			]);

			expect(await adapter.addMember(access, chatId, toIdentity(partnerPerson))).toEqual({
				ok: false,
				failure: 'REFUSED'
			});

			expect(await fetchMemberCount(access, chatId)).toBe(3);
		});

		it('refuses to add a member to a 1:1 chat or to remove one from it, and changes nothing', async () => {
			const { adapter, guest, licensed } = current();
			const { link, access } = await fetchLinkedAccess(guest);
			const chat = await current().makeOneOnOneChat(link, guest.type);
			const added = await fetchPerson(licensed);
			const refused = { ok: false, failure: 'REFUSED' };

			expect(await adapter.addMember(access, chat.chatId, toIdentity(added))).toEqual(refused);
			expect(await adapter.removeMember(access, chat.chatId, chat.other)).toEqual(refused);

			expect(await fetchMemberCount(access, chat.chatId)).toBe(2);
		});

		it('does not let an account outside a group chat find it to add a member to it or to remove one from it, and changes nothing', async () => {
			const { adapter, guest, licensed } = current();
			const member = await fetchLinkedAccess(licensed);
			const { access } = await fetchLinkedAccess(guest);
			const partnerPerson = makePartnerPerson();
			const chatId = await openGroupChat(member.access, licensed.type, [partnerPerson]);
			const added = await fetchPerson(guest);
			const notFound = { ok: false, failure: 'NOT_FOUND' };

			expect(await adapter.addMember(access, chatId, toIdentity(added))).toEqual(notFound);
			expect(await adapter.removeMember(access, chatId, partnerPerson)).toEqual(notFound);

			expect(await fetchMemberCount(member.access, chatId)).toBe(2);
		});

		it('answers RATE_LIMITED, UNSUPPORTED and TRANSIENT to an addition Microsoft throttles, forbids, or fails to answer, and adds the person only when the answer was lost', async (context) => {
			const { adapter, guest, licensed, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { access } = await fetchLinkedAccess(guest);
			const chatId = await openGroupChat(access, guest.type, [await fetchPerson(licensed)]);
			const added = makePartnerPerson();
			scriptFaults('addMember', [
				{ kind: 'rate_limited', retryAfterSeconds: 7 },
				{ kind: 'forbidden' },
				{ kind: 'unsent' },
				{ kind: 'unanswered' }
			]);

			expect(await adapter.addMember(access, chatId, toIdentity(added))).toEqual({
				ok: false,
				failure: 'RATE_LIMITED',
				retryAfterMs: 7_000
			});
			expect(await adapter.addMember(access, chatId, toIdentity(added))).toEqual({
				ok: false,
				failure: 'UNSUPPORTED',
				isForbidden: true
			});
			expect(await adapter.addMember(access, chatId, toIdentity(added))).toEqual({
				ok: false,
				failure: 'TRANSIENT'
			});
			expect(await fetchMemberCount(access, chatId)).toBe(2);
			expect(await adapter.addMember(access, chatId, toIdentity(added))).toEqual({
				ok: false,
				failure: 'TRANSIENT'
			});
			expect(await fetchMemberCount(access, chatId)).toBe(3);
		});

		it('removes a Teams user from a group chat through the licensed account, which then lists the others only, and reports the change as a system event', async () => {
			const { adapter, guest, licensed } = current();
			const { creator, access } = await fetchCreator(licensed);
			const kept = await fetchPerson(guest);
			const removed = makePartnerPerson();
			const chatId = await openGroupChat(access, licensed.type, [kept, removed]);
			const known = await fetchSettledMemberChangeIds(access, chatId);

			expect(await adapter.removeMember(access, chatId, removed)).toEqual({
				ok: true,
				value: null
			});

			const listed = expectSuccess(await adapter.listMembers(access, chatId));
			expectGroupMembers(listed, creator, [kept]);
			expect(listed.members).not.toContainEqual(
				expect.objectContaining({ teamsUserId: removed.teamsUserId })
			);
			await expectMemberChangeSince(access, chatId, known);
		});

		it('lists the others to the account removed from a group chat, and refuses it the messages with a 403', async () => {
			const { adapter, guest, licensed } = current();
			const { creator, access: remover } = await fetchCreator(licensed);
			const { access } = await fetchLinkedAccess(guest);
			const kept = makePartnerPerson();
			const removed = await fetchPerson(guest);
			const chatId = await openGroupChat(remover, licensed.type, [kept, removed]);
			const sent = expectSuccess(await adapter.sendMessage(remover, chatId, 'Bonjour'));
			expectSuccess(await adapter.readMessage(access, chatId, sent.id));

			expectSuccess(await adapter.removeMember(remover, chatId, removed));

			expectGroupMembers(expectSuccess(await adapter.listMembers(access, chatId)), creator, [kept]);
			expect(await adapter.readMessage(access, chatId, sent.id)).toEqual({
				ok: false,
				failure: 'REFUSED',
				isForbidden: true
			});
		});

		it('answers UNSUPPORTED to a removal the guest account asks for, which Teams forbids it, and removes nobody', async () => {
			const { adapter, guest, licensed } = current();
			const { access } = await fetchLinkedAccess(guest);
			const partnerPerson = makePartnerPerson();
			const chatId = await openGroupChat(access, guest.type, [
				partnerPerson,
				await fetchPerson(licensed)
			]);

			expect(await adapter.removeMember(access, chatId, partnerPerson)).toEqual({
				ok: false,
				failure: 'UNSUPPORTED',
				isForbidden: true
			});

			expect(await fetchMemberCount(access, chatId)).toBe(3);
		});

		it('removes a partner of another tenant from a group chat by their id and their tenant', async (context) => {
			const { adapter, licensed, partnerOfAnotherTenant } = current();
			if (partnerOfAnotherTenant === null) {
				return context.skip('The target has no partner of another tenant');
			}
			const { creator, access } = await fetchCreator(licensed);
			const kept = makePartnerPerson();
			const chatId = await openGroupChat(access, licensed.type, [
				kept,
				{ ...partnerOfAnotherTenant, type: 'Member' }
			]);

			expect(await adapter.removeMember(access, chatId, partnerOfAnotherTenant)).toEqual({
				ok: true,
				value: null
			});

			expectGroupMembers(expectSuccess(await adapter.listMembers(access, chatId)), creator, [kept]);
		});

		it('does not find a Teams user the group chat does not list, to remove, and removes nobody', async () => {
			const { adapter, guest, licensed } = current();
			const { access } = await fetchLinkedAccess(guest);
			const members = [await fetchPerson(licensed)];
			const chatId = await openGroupChat(access, guest.type, members);

			expect(await adapter.removeMember(access, chatId, makePartnerPerson())).toEqual({
				ok: false,
				failure: 'NOT_FOUND'
			});

			expect(await fetchMemberCount(access, chatId)).toBe(2);
		});

		it('answers UNSUPPORTED to a removal Teams forbids and TRANSIENT to one whose answer is lost, which took effect, and does not find the person again', async (context) => {
			const { adapter, guest, licensed, scriptFaults } = current();
			if (scriptFaults === null) return context.skip('The target cannot script faults');
			const { access } = await fetchLinkedAccess(licensed);
			const removed = makePartnerPerson();
			const chatId = await openGroupChat(access, licensed.type, [
				await fetchPerson(guest),
				removed
			]);
			scriptFaults('removeMember', [{ kind: 'forbidden' }, { kind: 'unanswered' }]);

			expect(await adapter.removeMember(access, chatId, removed)).toEqual({
				ok: false,
				failure: 'UNSUPPORTED',
				isForbidden: true
			});
			expect(await fetchMemberCount(access, chatId)).toBe(3);
			expect(await adapter.removeMember(access, chatId, removed)).toEqual({
				ok: false,
				failure: 'TRANSIENT'
			});
			expect(await fetchMemberCount(access, chatId)).toBe(2);
			expect(await adapter.removeMember(access, chatId, removed)).toEqual({
				ok: false,
				failure: 'NOT_FOUND'
			});
		});

		it("tells a change of a group chat's topic apart from a change of members, as a system event, and lists the new topic", async (context) => {
			const { adapter, guest, changeTopic } = current();
			if (changeTopic === null) return context.skip('The target cannot change the topic of a chat');
			const { access } = await fetchLinkedAccess(guest);
			const chatId = await openGroupChat(access, guest.type, [makePartnerPerson()]);
			const [creationId = ''] = await fetchSettledMemberChangeIds(access, chatId);
			const known = await fetchTopicChangeIds(access, chatId);
			const topic = `Contract ${randomUUID()}`;

			await changeTopic(chatId, topic);

			const changes = await waitForTopicChange(access, chatId, known);
			const changeId = changes.find((id) => !known.includes(id)) ?? '';
			// A topic's change is no change of members, and a chat's creation, which adds its members, is
			// no change of topic.
			expect(expectSuccess(await adapter.readMessage(access, chatId, changeId))).toMatchObject({
				chatId,
				isSystemEvent: true,
				isMemberChange: false,
				isTopicChange: true
			});
			expect(expectSuccess(await adapter.readMessage(access, chatId, creationId))).toMatchObject({
				isSystemEvent: true,
				isMemberChange: true,
				isTopicChange: false
			});
			expect(expectSuccess(await adapter.listMembers(access, chatId)).topic).toBe(topic);
		});

		it("tells a group chat's topic taken away as a change of topic, and lists none", async (context) => {
			const { adapter, guest, changeTopic } = current();
			if (changeTopic === null) return context.skip('The target cannot change the topic of a chat');
			const { access } = await fetchLinkedAccess(guest);
			const chatId = await openGroupChat(access, guest.type, [makePartnerPerson()]);
			const before = await fetchTopicChangeIds(access, chatId);
			await changeTopic(chatId, `Contract ${randomUUID()}`);
			const given = await waitForTopicChange(access, chatId, before);

			await changeTopic(chatId, null);

			const taken = await waitForTopicChange(access, chatId, given);
			const takenId = taken.find((id) => !given.includes(id)) ?? '';
			expect(expectSuccess(await adapter.readMessage(access, chatId, takenId))).toMatchObject({
				isSystemEvent: true,
				isTopicChange: true
			});
			expect(expectSuccess(await adapter.listMembers(access, chatId)).topic).toBeNull();
		});

		it('answers UNSUPPORTED to add and remove a member for a link without them, and leaves them out of the capabilities', async (context) => {
			const account = current().withoutMemberChanges;
			if (account === null) return context.skip('The target has no account without addMember');
			const { adapter } = current();
			const { link, access } = await fetchLinkedAccess(account);
			const unsupported = { ok: false, failure: 'UNSUPPORTED' };
			const person = makePartnerPerson();

			const capabilities = expectSuccess(await adapter.listCapabilities(link));
			expect(capabilities).not.toContain('addMember');
			expect(capabilities).not.toContain('removeMember');
			expect(await adapter.addMember(access, 'any', toIdentity(person))).toEqual(unsupported);
			expect(await adapter.removeMember(access, 'any', person)).toEqual(unsupported);
		});

		it('answers UNSUPPORTED to resolve an identity and to create a chat for a link without them, and leaves them out of the capabilities', async (context) => {
			const account = current().withoutCreateChat;
			if (account === null) return context.skip('The target has no account without createChat');
			const { adapter, partner } = current();
			const { link, access } = await fetchLinkedAccess(account);
			const unsupported = { ok: false, failure: 'UNSUPPORTED' };
			const named: ResolvedIdentity = {
				tenantId: link.tenantId,
				userReference: partner.email,
				type: 'Member',
				isVerified: false
			};

			const capabilities = expectSuccess(await adapter.listCapabilities(link));
			expect(capabilities).not.toContain('resolveIdentity');
			expect(capabilities).not.toContain('createChat');
			expect(await adapter.resolveIdentity(link, partner.email)).toEqual(unsupported);
			expect(await adapter.createChat(access, account.type, named)).toEqual(unsupported);
			expect(await adapter.createGroupChat(access, account.type, [named])).toEqual(unsupported);
		});

		it('answers UNSUPPORTED to send a message for a link without sendMessage, and leaves it out of the capabilities', async (context) => {
			const account = current().withoutSendMessage;
			if (account === null) return context.skip('The target has no account without sendMessage');
			const { adapter } = current();
			const { link, access } = await fetchLinkedAccess(account);

			expect(expectSuccess(await adapter.listCapabilities(link))).not.toContain('sendMessage');
			expect(await adapter.sendMessage(access, 'any', 'Bonjour')).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
			expect(await adapter.sendImage(access, 'any', CONTRACT_IMAGE, '')).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
			expect(await adapter.sendReply(access, 'any', 'any', 'Bonjour')).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
			expect(await adapter.setReaction(access, 'any', 'any', '👍')).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
			expect(await adapter.unsetReaction(access, 'any', 'any', '👍')).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
			expect(await adapter.editMessage(access, 'any', 'any', 'Bonjour')).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
			expect(await adapter.deleteMessage(access, 'any', 'any')).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
		});

		it('answers UNSUPPORTED to each receiveEvents operation of a link without it, and leaves it out of the capabilities', async (context) => {
			const account = current().withoutReceiveEvents;
			if (account === null) return context.skip('The target has no account without receiveEvents');
			const { adapter } = current();
			const { link, access } = await fetchLinkedAccess(account);
			const expiresAt = new Date(Date.now() + HOUR_MS);
			const period = { after: new Date(Date.now() - HOUR_MS), before: new Date() };
			const unsupported = { ok: false, failure: 'UNSUPPORTED' };

			expect(expectSuccess(await adapter.listCapabilities(link))).not.toContain('receiveEvents');
			expect(
				await adapter.createSubscription(access, makeSubscriptionRequest(current(), expiresAt))
			).toEqual(unsupported);
			expect(await adapter.renewSubscription(access, 'any', expiresAt)).toEqual(unsupported);
			expect(await adapter.deleteSubscription(access, 'any')).toEqual(unsupported);
			expect(await adapter.readMessage(access, 'any', 'any')).toEqual(unsupported);
			expect(await adapter.readImage(access, 'any', 'any', 'any')).toEqual(unsupported);
			expect(await adapter.listChatsSince(access, period.after)).toEqual(unsupported);
			expect(await adapter.listMessagesModified(access, 'any', period)).toEqual(unsupported);
			expect(await adapter.listRecentMessages(access, 'any', period.before, 10)).toEqual(
				unsupported
			);
		});

		it("answers UNSUPPORTED to the files access of a link whose tenant did not consent to Files.Read.All, and leaves the link's refresh token to serve", async (context) => {
			const account = current().withoutFileConsent;
			if (account === null) {
				return context.skip('The target has no account of a tenant without the consent');
			}
			const { adapter } = current();
			const kept = await fetchKeptLink(current(), links, account);

			expect(await adapter.refreshFileAccess(kept.link, kept.refreshToken)).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
			expect((await fetchLinkedAccess(account)).link).toEqual(kept.link);
		});

		it("answers UNSUPPORTED to the photo access of a link whose tenant did not consent to User.ReadBasic.All, and leaves the link's refresh token to serve", async (context) => {
			const account = current().withoutPhotoConsent;
			if (account === null) {
				return context.skip('The target has no account of a tenant without the consent');
			}
			const { adapter } = current();
			const kept = await fetchKeptLink(current(), links, account);

			expect(await adapter.refreshPhotoAccess(kept.link, kept.refreshToken)).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
			expect((await fetchLinkedAccess(account)).link).toEqual(kept.link);
		});

		it("answers UNSUPPORTED to the edit access of a link whose tenant did not consent to Chat.ReadWrite, and leaves the link's refresh token to serve", async (context) => {
			const account = current().withoutEditConsent;
			if (account === null) {
				return context.skip('The target has no account of a tenant without the consent');
			}
			const { adapter } = current();
			const kept = await fetchKeptLink(current(), links, account);

			expect(await adapter.refreshEditAccess(kept.link, kept.refreshToken)).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
			expect((await fetchLinkedAccess(account)).link).toEqual(kept.link);
		});

		it('answers UNSUPPORTED to list members for a link without listMembers, and leaves it out of the capabilities', async (context) => {
			const account = current().withoutListMembers;
			if (account === null) return context.skip('The target has no account without listMembers');
			const { adapter } = current();
			const { link, access } = await fetchLinkedAccess(account);

			expect(expectSuccess(await adapter.listCapabilities(link))).not.toContain('listMembers');
			expect(await adapter.listMembers(access, 'any')).toEqual({
				ok: false,
				failure: 'UNSUPPORTED'
			});
		});
	});
}

interface LinkedAccess {
	readonly link: LinkedAccount;
	readonly access: LinkAccess;
}

interface KeptLink {
	readonly link: LinkedAccount;
	readonly refreshToken: string;
}

type KeptLinks = Map<ContractAccount, KeptLink>;

// Each account signs in once, since a person signs in against Graph. Each test then refreshes the
// link's access, as the bridge does before each call, and keeps the refresh token that replaces
// the one it used.
async function fetchKeptAccess(
	target: ContractTarget,
	links: KeptLinks,
	account: ContractAccount
): Promise<LinkedAccess> {
	const kept = await fetchKeptLink(target, links, account);
	const refreshed = expectSuccess(await target.adapter.refreshAccess(kept.link, kept.refreshToken));
	links.set(account, { link: kept.link, refreshToken: refreshed.refreshToken });
	return { link: kept.link, access: refreshed.access };
}

// The account's link and the refresh token it holds, after the account's one sign-in.
async function fetchKeptLink(
	target: ContractTarget,
	links: KeptLinks,
	account: ContractAccount
): Promise<KeptLink> {
	const kept = links.get(account);
	if (kept !== undefined) return kept;
	const connection = expectSuccess(
		await connect(target.adapter, target, account, await authorize(target, account))
	);
	const signedIn = { link: toLink(connection), refreshToken: connection.refreshToken };
	links.set(account, signedIn);
	return signedIn;
}

function toLink(connection: Connection): LinkedAccount {
	return { tenantId: connection.account.tenantId, teamsUserId: connection.account.id };
}

function makeSubscriptionRequest(target: ContractTarget, expiresAt: Date): SubscriptionRequest {
	return {
		notificationUrl: target.notificationUrl,
		lifecycleNotificationUrl: target.lifecycleNotificationUrl,
		clientState: randomBytes(32).toString('base64url'),
		expiresAt
	};
}

// Microsoft may round an expiry it accepts.
function expectAbout(actual: Date, expected: Date): void {
	expect(Math.abs(actual.getTime() - expected.getTime())).toBeLessThan(60_000);
}

export async function authorize(
	target: ContractSignIn,
	account: ContractAccount
): Promise<Authorization> {
	const codeVerifier = randomBytes(32).toString('base64url');
	const state = randomBytes(32).toString('base64url');
	const url = target.adapter.makeAuthorizeUrl({
		tenantId: account.tenantId,
		state,
		codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
		loginHint: account.email,
		redirectUri: target.redirectUri
	});
	const redirect = await target.signIn(url, account.email);
	expect(`${redirect.origin}${redirect.pathname}`).toBe(target.redirectUri);
	expect(redirect.searchParams.get('state')).toBe(state);
	const code = redirect.searchParams.get('code');
	if (code === null) throw new Error('The sign-in gave no authorization code');
	return { code, codeVerifier };
}

export async function connect(
	adapter: TeamsAdapter,
	target: Pick<ContractTarget, 'redirectUri'>,
	account: ContractAccount,
	authorization: Authorization
): Promise<AdapterResult<Connection>> {
	return adapter.connect({
		tenantId: account.tenantId,
		code: authorization.code,
		codeVerifier: authorization.codeVerifier,
		redirectUri: target.redirectUri
	});
}

function expectSuccess<T>(result: AdapterResult<T>): T {
	if (!result.ok) throw new Error(`The adapter answered ${result.failure}`);
	return result.value;
}

// A Teams user of a chat, with the type their tenant gives them.
interface ContractPerson extends TeamsUser {
	readonly type: TeamsUserType;
}

// A linked account that opens or changes a chat: its link, itself as a person of the chat, and its
// access.
interface CreatorAccess {
	readonly link: LinkedAccount;
	readonly creator: ContractPerson;
	readonly access: LinkAccess;
}

function toIdentity(person: ContractPerson): ResolvedIdentity {
	return {
		tenantId: person.tenantId,
		userReference: person.teamsUserId,
		type: person.type,
		isVerified: true
	};
}

// The role Create chat gives a member of a chat the creator's tenant opens: "In-tenant guest users
// must be assigned the guest role. Out-of-tenant external users must be assigned with owner role."
// (Create chat, updated 2025-12-03, read 2026-12-24). A guest account of another tenant is an
// out-of-tenant user, so an owner.
function computeCreationRole(creatorTenantId: string, person: ContractPerson): 'owner' | 'guest' {
	return person.type === 'Guest' && isSameTenant(person.tenantId, creatorTenantId)
		? 'guest'
		: 'owner';
}

// The chat lists the creator and the people, each of their tenant, with the role their tenant gives
// them in a chat the creator opened or changed.
function expectGroupMembers(
	listed: ChatMembers,
	creator: ContractPerson,
	people: readonly ContractPerson[]
): void {
	expect(listed.chatType).toBe('group');
	expect(listed.members).toHaveLength(people.length + 1);
	for (const member of [creator, ...people]) {
		expect(listed.members).toContainEqual(
			expect.objectContaining({
				tenantId: member.tenantId,
				teamsUserId: member.teamsUserId,
				roles: [computeCreationRole(creator.tenantId, member)]
			})
		);
	}
}

// A group chat's id, of the form Graph gives one (feasibility study, §8.4), that names no chat.
function makeUnknownChatId(): string {
	return `19:${randomBytes(16).toString('hex')}@thread.v2`;
}

function expectListed<T extends { readonly id: string }>(messages: readonly T[], id: string): T {
	const listed = messages.find((message) => message.id === id);
	if (listed === undefined) throw new Error(`The list lacks message ${id}`);
	return listed;
}

function isKnownCapability(capability: string): boolean {
	return (CAPABILITIES as readonly string[]).includes(capability);
}

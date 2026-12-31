import { isCertificateClient, type ConfidentialClient } from '../../config.js';
import { makeShownName } from '../../infra/shown-name.js';
import { callSpaced, makeSpacing } from '../../infra/spacing.js';
import { makeClientAssertion } from '../client-assertion.js';
import {
	IMAGE_READ_SPACING_MS,
	checkDeletion,
	checkEdit,
	computeUnshownAttachmentCount,
	findMembershipId,
	getAttachedFiles,
	getHostedImages,
	getQuotedMessageIds,
	makeChatCreation,
	makeFileUrlMessageCreation,
	makeGroupChatCreation,
	makeImageMessageCreation,
	makeMessageCreation,
	makeMessageEdit,
	makePersonMember,
	makeReplyCreation,
	makeSubscriptionCreation,
	toAdapterFailure,
	toApartAccessFailure,
	toChatCreationFailure,
	toGroupChatCreationFailure,
	toRefreshFailure,
	toSendFailure,
	toSubscriptionCreationFailure,
	toTokenFailure,
	type CallFailure
} from '../graph/protocol.js';
import {
	EDIT_SCOPES,
	FILE_SCOPES,
	PHOTO_SCOPES,
	SIGN_IN_SCOPES,
	isMemberChangeEventDetail,
	isTopicChangeEventDetail,
	makeAuthorizeUrlAt,
	makeUnverifiedIdentity,
	type AdapterFailure,
	type AccountAddress,
	type AdapterResult,
	type Capability,
	type ChatActivity,
	type ChatMembers,
	type FileContent,
	type ImageContent,
	type LinkedAccount,
	type ListedMessage,
	type OpenedChat,
	type RefreshedAccess,
	type SentMessage,
	type Subscription,
	type TeamsAdapter,
	type TeamsMessage
} from '../port.js';
import {
	toMessageToChange,
	type ChatWithLastMessage,
	type ChatWithMembers,
	type SimulatedChats,
	type SimulatedFile,
	type SimulatedMessage
} from './chats.js';
import type { GraphAnswer, SimulatedGraph, SimulatedSubscription } from './graph.js';
import type {
	CallingOperation,
	ClientAuthentication,
	ScriptedFault,
	SimulatedMicrosoft,
	TokenError
} from './microsoft.js';

// The operations the simulator offers, for a link whose account does not lack them.
const SIMULATED_CAPABILITIES: readonly Capability[] = [
	'sendMessage',
	'receiveEvents',
	'resolveIdentity',
	'createChat',
	'listMembers',
	'addMember',
	'removeMember'
];

export interface SimulatorAdapterOptions {
	readonly microsoft: SimulatedMicrosoft;
	readonly graph: SimulatedGraph;
	readonly chats: SimulatedChats;
	// Where browsers reach the simulator's sign-in pages.
	readonly publicUrl: string;
	readonly client: ConfidentialClient;
}

// What a request to a tenant's token endpoint carries to prove the app, as the Graph client sends
// it: the secret, or an assertion for that endpoint, under the simulator's address.
function authenticateClient(
	client: ConfidentialClient,
	publicUrl: string,
	tenantId: string
): ClientAuthentication {
	if (!isCertificateClient(client)) {
		return { clientId: client.clientId, clientSecret: client.clientSecret };
	}
	const tokenEndpoint = `${publicUrl.replace(/\/+$/, '')}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
	return {
		clientId: client.clientId,
		clientAssertion: makeClientAssertion(client.clientId, client.credential, tokenEndpoint)
	};
}

type FailureReading = (failure: CallFailure) => AdapterResult<never>;

// The operations that call the token endpoint.
type TokenOperation =
	'connect' | 'refreshAccess' | 'refreshFileAccess' | 'refreshPhotoAccess' | 'refreshEditAccess';

// What an operation reads each error of the token endpoint as.
type TokenErrorReading = Readonly<Record<TokenError, AdapterFailure>>;

// What a refused token request means, as protocol.ts reads Graph's token endpoint: the link's
// refresh token no longer serves, a permission lacks consent, Microsoft rejected the bridge's own
// credentials, or Microsoft was too busy to answer. A refusal of the files, the photo or the edit
// access alone breaks no link, and a refused sign-in links nothing.
const TOKEN_FAILURES: Readonly<Record<TokenOperation, TokenErrorReading>> = {
	connect: {
		invalid_grant: 'REFUSED',
		consent_required: 'REFUSED',
		invalid_client: 'CREDENTIALS_REJECTED',
		temporarily_unavailable: 'REFUSED'
	},
	refreshAccess: {
		invalid_grant: 'SIGN_IN_REQUIRED',
		consent_required: 'UNSUPPORTED',
		invalid_client: 'CREDENTIALS_REJECTED',
		temporarily_unavailable: 'TRANSIENT'
	},
	refreshFileAccess: {
		invalid_grant: 'REFUSED',
		consent_required: 'UNSUPPORTED',
		invalid_client: 'CREDENTIALS_REJECTED',
		temporarily_unavailable: 'TRANSIENT'
	},
	refreshPhotoAccess: {
		invalid_grant: 'REFUSED',
		consent_required: 'UNSUPPORTED',
		invalid_client: 'CREDENTIALS_REJECTED',
		temporarily_unavailable: 'TRANSIENT'
	},
	refreshEditAccess: {
		invalid_grant: 'REFUSED',
		consent_required: 'UNSUPPORTED',
		invalid_client: 'CREDENTIALS_REJECTED',
		temporarily_unavailable: 'TRANSIENT'
	}
};

// A fault scripted on a token operation reads as the Graph adapter reads the token endpoint's
// answers, a 401 included, which concerns the bridge's client there and not a link.
const TOKEN_FAULT_READINGS: Readonly<Record<TokenOperation, FailureReading>> = {
	connect: toTokenFailure,
	refreshAccess: toRefreshFailure,
	refreshFileAccess: toApartAccessFailure,
	refreshPhotoAccess: toApartAccessFailure,
	refreshEditAccess: toApartAccessFailure
};

// The TeamsAdapter on the simulator: it calls the simulated Microsoft as the Graph adapter calls
// Microsoft, as a confidential client.
export function makeSimulatorAdapter(options: SimulatorAdapterOptions): TeamsAdapter {
	const { microsoft, graph, chats, client } = options;
	const findCapabilities = (link: LinkedAccount): readonly Capability[] | null => {
		const user = microsoft.findUser(link.tenantId, link.teamsUserId);
		if (user === null) return null;
		return SIMULATED_CAPABILITIES.filter((capability) => !user.lacks.includes(capability));
	};
	// An operation the link lacks answers UNSUPPORTED before it reaches Graph.
	const ifCapable = async <T extends object | null>(
		link: LinkedAccount,
		capability: Capability,
		operation: () => Promise<AdapterResult<T>>
	): Promise<AdapterResult<T>> =>
		(findCapabilities(link)?.includes(capability) ?? false)
			? operation()
			: { ok: false, failure: 'UNSUPPORTED' };
	// A call meets the fault the tests scripted for it, read as the Graph adapter reads the same
	// failure: a 429, or a request that never reaches Microsoft, takes no effect; an answer is lost
	// once Microsoft acted.
	const callMicrosoft = async <T extends object | null>(
		operation: CallingOperation,
		readFailure: FailureReading,
		call: () => Promise<AdapterResult<T>>
	): Promise<AdapterResult<T>> => {
		const fault = microsoft.takeFault(operation);
		if (fault !== null && fault.kind !== 'unanswered') return readFailure(makeFaultFailure(fault));
		const result = await call();
		return fault?.kind === 'unanswered' ? readFailure({ kind: 'unanswered' }) : result;
	};
	const refreshLink = (
		operation: Exclude<TokenOperation, 'connect'>,
		scopes: readonly string[],
		link: LinkedAccount,
		refreshToken: string
	): Promise<AdapterResult<RefreshedAccess>> =>
		callMicrosoft(operation, TOKEN_FAULT_READINGS[operation], async () => {
			const refreshed = await microsoft.refresh({
				...authenticateClient(client, options.publicUrl, link.tenantId),
				refreshToken,
				scopes
			});
			if (!refreshed.ok) {
				return { ok: false, failure: TOKEN_FAILURES[operation][refreshed.error] };
			}
			const account = microsoft.findAccount(refreshed.accessToken);
			if (account?.tenantId !== link.tenantId || account.id !== link.teamsUserId) {
				return { ok: false, failure: 'REFUSED' };
			}
			return {
				ok: true,
				value: {
					access: { ...link, accessToken: refreshed.accessToken },
					refreshToken: refreshed.refreshToken
				}
			};
		});
	const imageReads = makeSpacing(IMAGE_READ_SPACING_MS);
	return {
		makeAuthorizeUrl: (request) => makeAuthorizeUrlAt(options.publicUrl, client.clientId, request),
		connect: (signIn) =>
			callMicrosoft('connect', TOKEN_FAULT_READINGS.connect, async () => {
				const redeemed = microsoft.redeemCode({
					...authenticateClient(client, options.publicUrl, signIn.tenantId),
					code: signIn.code,
					codeVerifier: signIn.codeVerifier,
					redirectUri: signIn.redirectUri
				});
				if (!redeemed.ok) return { ok: false, failure: TOKEN_FAILURES.connect[redeemed.error] };
				const account = microsoft.findAccount(redeemed.accessToken);
				if (account === null) return { ok: false, failure: 'REFUSED' };
				return {
					ok: true,
					value: {
						account: {
							id: account.id,
							tenantId: account.tenantId,
							type: account.type,
							email: account.email
						},
						refreshToken: redeemed.refreshToken
					}
				};
			}),
		refreshAccess: (link, refreshToken) =>
			refreshLink('refreshAccess', SIGN_IN_SCOPES, link, refreshToken),
		refreshFileAccess: (link, refreshToken) =>
			refreshLink('refreshFileAccess', FILE_SCOPES, link, refreshToken),
		refreshPhotoAccess: (link, refreshToken) =>
			refreshLink('refreshPhotoAccess', PHOTO_SCOPES, link, refreshToken),
		refreshEditAccess: (link, refreshToken) =>
			refreshLink('refreshEditAccess', EDIT_SCOPES, link, refreshToken),
		listCapabilities: async (link) => {
			const capabilities = findCapabilities(link);
			return capabilities === null
				? { ok: false, failure: 'REFUSED' }
				: { ok: true, value: capabilities };
		},
		resolveIdentity: (link, email) =>
			ifCapable(link, 'resolveIdentity', async () => ({
				ok: true,
				value: makeUnverifiedIdentity(link, email)
			})),
		createChat: (access, accountType, person) =>
			ifCapable(access, 'createChat', () =>
				callMicrosoft(
					'createChat',
					toChatCreationFailure,
					async (): Promise<AdapterResult<OpenedChat>> => {
						const answer = await chats.createChatAs(
							access.accessToken,
							makeChatCreation(access, accountType, person)
						);
						return 'value' in answer
							? { ok: true, value: { chatId: answer.value.id } }
							: toChatCreationFailure(makeStatusFailure(answer.status));
					}
				)
			),
		createGroupChat: (access, accountType, people) =>
			ifCapable(access, 'createChat', () =>
				callMicrosoft(
					'createGroupChat',
					toGroupChatCreationFailure,
					async (): Promise<AdapterResult<OpenedChat>> => {
						const answer = await chats.createChatAs(
							access.accessToken,
							makeGroupChatCreation(access, accountType, people)
						);
						return 'value' in answer
							? { ok: true, value: { chatId: answer.value.id } }
							: toGroupChatCreationFailure(makeStatusFailure(answer.status));
					}
				)
			),
		addMember: (access, chatId, person) =>
			ifCapable(access, 'addMember', () =>
				callMicrosoft('addMember', toChatCreationFailure, async (): Promise<AdapterResult<null>> =>
					toNothing(
						await chats.addMemberAs(access.accessToken, chatId, makePersonMember(access, person)),
						toChatCreationFailure
					)
				)
			),
		removeMember: (access, chatId, user) =>
			ifCapable(access, 'removeMember', () =>
				callMicrosoft(
					'removeMember',
					toChatCreationFailure,
					async (): Promise<AdapterResult<null>> => {
						const memberships = await chats.listMemberships(access.accessToken, chatId);
						if (!('value' in memberships)) {
							return toChatCreationFailure(makeStatusFailure(memberships.status));
						}
						const membershipId = findMembershipId(memberships.value, user);
						if (membershipId === null) return { ok: false, failure: 'NOT_FOUND' };
						return toNothing(
							await chats.removeMemberAs(access.accessToken, chatId, membershipId),
							toChatCreationFailure
						);
					}
				)
			),
		sendMessage: (access, chatId, text) =>
			ifCapable(access, 'sendMessage', () =>
				callMicrosoft('sendMessage', toSendFailure, async () =>
					toSentMessage(
						await chats.sendMessage(access.accessToken, chatId, makeMessageCreation(text))
					)
				)
			),
		sendImage: (access, chatId, image, caption) =>
			ifCapable(access, 'sendMessage', () =>
				callMicrosoft('sendImage', toSendFailure, async () =>
					toSentMessage(
						await chats.sendMessage(
							access.accessToken,
							chatId,
							makeImageMessageCreation(caption, image)
						)
					)
				)
			),
		sendFileUrl: (access, chatId, file, caption) =>
			ifCapable(access, 'sendMessage', () =>
				callMicrosoft('sendFileUrl', toSendFailure, async () =>
					toSentMessage(
						await chats.sendMessage(
							access.accessToken,
							chatId,
							makeFileUrlMessageCreation(caption, file)
						)
					)
				)
			),
		sendReply: (access, chatId, quotedMessageId, text) =>
			ifCapable(access, 'sendMessage', () =>
				callMicrosoft('sendReply', toSendFailure, async () =>
					toSentMessage(
						await chats.replyWithQuote(
							access.accessToken,
							chatId,
							makeReplyCreation(quotedMessageId, text)
						)
					)
				)
			),
		setReaction: (access, chatId, messageId, reactionType) =>
			ifCapable(access, 'sendMessage', () =>
				callMicrosoft('setReaction', toAdapterFailure, async () =>
					toNothing(await chats.setReactionAs(access.accessToken, chatId, messageId, reactionType))
				)
			),
		unsetReaction: (access, chatId, messageId, reactionType) =>
			ifCapable(access, 'sendMessage', () =>
				callMicrosoft('unsetReaction', toAdapterFailure, async () =>
					toNothing(
						await chats.unsetReactionAs(access.accessToken, chatId, messageId, reactionType)
					)
				)
			),
		// As the Graph adapter does: the message is read, and what it holds, with who wrote it, decides
		// what the edit sends and whether it is made.
		editMessage: (access, chatId, messageId, text) =>
			ifCapable(access, 'sendMessage', () =>
				callMicrosoft('editMessage', toAdapterFailure, async (): Promise<AdapterResult<null>> => {
					const read = await chats.readMessage(access.accessToken, chatId, messageId);
					if (!('value' in read)) return toAdapterFailure(makeStatusFailure(read.status));
					const message = toMessageToChange(read.value);
					const refusal = checkEdit(message, access);
					if (refusal !== null) return refusal;
					return toNothing(
						await chats.editMessageAs(
							access.accessToken,
							chatId,
							messageId,
							makeMessageEdit(message, text)
						)
					);
				})
			),
		deleteMessage: (access, chatId, messageId) =>
			ifCapable(access, 'sendMessage', () =>
				callMicrosoft('deleteMessage', toAdapterFailure, async (): Promise<AdapterResult<null>> => {
					const read = await chats.readMessage(access.accessToken, chatId, messageId);
					if (!('value' in read)) return toAdapterFailure(makeStatusFailure(read.status));
					const checked = checkDeletion(toMessageToChange(read.value), access);
					if (checked === 'done') return { ok: true, value: null };
					if (checked !== null) return checked;
					return toNothing(await chats.softDeleteAs(access.accessToken, chatId, messageId));
				})
			),
		createSubscription: (access, request) =>
			ifCapable(access, 'receiveEvents', () =>
				callMicrosoft('createSubscription', toSubscriptionCreationFailure, async () =>
					toSubscription(
						await graph.createSubscription(
							access.accessToken,
							makeSubscriptionCreation(access, request)
						),
						toSubscriptionCreationFailure
					)
				)
			),
		renewSubscription: (access, subscriptionId, expiresAt) =>
			ifCapable(access, 'receiveEvents', () =>
				callMicrosoft('renewSubscription', toAdapterFailure, async () =>
					toSubscription(
						await graph.renewSubscription(
							access.accessToken,
							subscriptionId,
							expiresAt.toISOString()
						),
						toAdapterFailure
					)
				)
			),
		deleteSubscription: (access, subscriptionId) =>
			ifCapable(access, 'receiveEvents', () =>
				callMicrosoft(
					'deleteSubscription',
					toAdapterFailure,
					async (): Promise<AdapterResult<null>> => {
						const answer = await graph.deleteSubscription(access.accessToken, subscriptionId);
						return 'value' in answer
							? { ok: true, value: null }
							: toAdapterFailure(makeStatusFailure(answer.status));
					}
				)
			),
		readMessage: (access, chatId, messageId) =>
			ifCapable(access, 'receiveEvents', () =>
				callMicrosoft('readMessage', toAdapterFailure, async () =>
					toTeamsMessage(await chats.readMessage(access.accessToken, chatId, messageId))
				)
			),
		readImage: (access, chatId, messageId, imageId) =>
			ifCapable(access, 'receiveEvents', () =>
				callSpaced(imageReads, chatId, () =>
					callMicrosoft('readImage', toAdapterFailure, async () =>
						toImageContent(
							await chats.readHostedContent(access.accessToken, chatId, messageId, imageId)
						)
					)
				)
			),
		readFile: (access, file, maxBytes) =>
			callMicrosoft('readFile', toAdapterFailure, async () =>
				toFileContent(await chats.readFile(access.accessToken, file.location), maxBytes)
			),
		findFile: (access, file) =>
			callMicrosoft('findFile', toAdapterFailure, async () => {
				const found = await chats.readFile(access.accessToken, file.location, 'findFile');
				return 'value' in found
					? { ok: true, value: null }
					: toAdapterFailure(makeStatusFailure(found.status));
			}),
		readUserPhoto: (access, user) =>
			callMicrosoft('readUserPhoto', toAdapterFailure, async () =>
				toImageContent(await chats.readPhoto(access.accessToken, user.teamsUserId))
			),
		// The address the account carries now: its tokens hold the one it signed in with.
		readAccountEmail: (access) =>
			callMicrosoft(
				'readAccountEmail',
				toAdapterFailure,
				async (): Promise<AdapterResult<AccountAddress>> => {
					const account = microsoft.findAccount(access.accessToken);
					const user = account === null ? null : microsoft.findUserById(account.id);
					return user === null
						? toAdapterFailure(makeStatusFailure(401))
						: { ok: true, value: { email: user.email } };
				}
			),
		listMembers: (access, chatId) =>
			ifCapable(access, 'listMembers', () =>
				callMicrosoft('listMembers', toAdapterFailure, async () =>
					toChatMembers(await chats.readChat(access.accessToken, chatId))
				)
			),
		listChatsSince: (access, since) =>
			ifCapable(access, 'receiveEvents', () =>
				callMicrosoft('listChatsSince', toAdapterFailure, async () =>
					toChatActivities(await chats.listChats(access.accessToken), since)
				)
			),
		listMessagesModified: (access, chatId, period) =>
			ifCapable(access, 'receiveEvents', () =>
				callMicrosoft('listMessagesModified', toAdapterFailure, async () =>
					toListedMessages(await chats.listMessages(access.accessToken, chatId, period))
				)
			),
		listRecentMessages: (access, chatId, before, count) =>
			ifCapable(access, 'receiveEvents', () =>
				callMicrosoft('listRecentMessages', toAdapterFailure, async () =>
					toRecentMessages(
						await chats.listRecentMessages(access.accessToken, chatId, before, count)
					)
				)
			),
		isHealthy: async () => microsoft.isHealthy
	};
}

type AnsweredFailure = Extract<CallFailure, { readonly kind: 'answered' }>;

// The simulated Graph's statuses name no wait and no challenge.
function makeStatusFailure(status: number): AnsweredFailure {
	return {
		kind: 'answered',
		status,
		retryAfterMs: null,
		code: null,
		errorCodes: [],
		challenge: null,
		blockedBy: null,
		namesLicence: false
	};
}

// A fault that befalls a call before Microsoft acts on it, as Graph's answer would read.
function makeFaultFailure(fault: Exclude<ScriptedFault, { kind: 'unanswered' }>): CallFailure {
	if (fault.kind === 'unsent') return { kind: 'unsent' };
	if (fault.kind === 'refused') return makeStatusFailure(400);
	if (fault.kind === 'unauthorized') return makeStatusFailure(401);
	if (fault.kind === 'claims_challenge') {
		return { ...makeStatusFailure(401), challenge: 'insufficient_claims' };
	}
	if (fault.kind === 'forbidden') {
		return { ...makeStatusFailure(403), namesLicence: fault.namesLicence ?? false };
	}
	const { retryAfterSeconds } = fault;
	return {
		...makeStatusFailure(429),
		retryAfterMs: retryAfterSeconds === null ? null : retryAfterSeconds * 1_000
	};
}

function toSentMessage(answer: GraphAnswer<SimulatedMessage>): AdapterResult<SentMessage> {
	if (!('value' in answer)) return toSendFailure(makeStatusFailure(answer.status));
	return { ok: true, value: { id: answer.value.id } };
}

// An answer that carries nothing but its status, as setReaction's 204, read as the operation reads
// a failure.
function toNothing(
	answer: GraphAnswer<null>,
	readFailure: FailureReading = toAdapterFailure
): AdapterResult<null> {
	if (!('value' in answer)) return readFailure(makeStatusFailure(answer.status));
	return { ok: true, value: null };
}

function toTeamsMessage(answer: GraphAnswer<SimulatedMessage>): AdapterResult<TeamsMessage> {
	if (!('value' in answer)) return toAdapterFailure(makeStatusFailure(answer.status));
	return { ok: true, value: normalizeMessage(answer.value) };
}

// Graph lists a chat's messages newest first; the port gives the oldest first. That Graph lists a
// deleted message, as here, is a hypothesis the contract suite checks (port.ts).
function toListedMessages(
	answer: GraphAnswer<readonly SimulatedMessage[]>
): AdapterResult<readonly ListedMessage[]> {
	if (!('value' in answer)) return toAdapterFailure(makeStatusFailure(answer.status));
	const listed = answer.value.map(
		({ id, createdAt, lastModifiedAt, deletedAt }): ListedMessage => ({
			id,
			createdAt,
			lastModifiedAt,
			deletedAt
		})
	);
	return { ok: true, value: listed.reverse() };
}

function toRecentMessages(
	answer: GraphAnswer<readonly SimulatedMessage[]>
): AdapterResult<readonly TeamsMessage[]> {
	if (!('value' in answer)) return toAdapterFailure(makeStatusFailure(answer.status));
	const listed = answer.value.flatMap((message) =>
		message.deletedAt === null ? [normalizeMessage(message)] : []
	);
	return { ok: true, value: listed };
}

function normalizeMessage(message: SimulatedMessage): TeamsMessage {
	const {
		id,
		chatId,
		from,
		body,
		attachments,
		reactions,
		eventDetail,
		createdAt,
		deletedAt,
		lastEditedAt
	} = message;
	return {
		id,
		chatId,
		sender: from === null ? null : { tenantId: from.tenantId, teamsUserId: from.id },
		isSystemEvent: eventDetail !== null,
		isMemberChange: isMemberChangeEventDetail(eventDetail),
		isTopicChange: isTopicChangeEventDetail(eventDetail),
		body,
		images: getHostedImages(body),
		files: getAttachedFiles(attachments),
		unshownAttachments: computeUnshownAttachmentCount(attachments),
		quotedMessageIds: getQuotedMessageIds(attachments),
		reactions: reactions.map(({ reactionType, user, createdAt: reactedAt }) => ({
			reactionType,
			user: { tenantId: user.tenantId, teamsUserId: user.id },
			createdAt: reactedAt
		})),
		createdAt,
		deletedAt,
		editedAt: lastEditedAt
	};
}

function toImageContent(answer: GraphAnswer<ImageContent>): AdapterResult<ImageContent> {
	if (!('value' in answer)) return toAdapterFailure(makeStatusFailure(answer.status));
	const { bytes, contentType } = answer.value;
	return { ok: true, value: { bytes, contentType } };
}

function toFileContent(
	answer: GraphAnswer<SimulatedFile>,
	maxBytes: number
): AdapterResult<FileContent> {
	if (!('value' in answer)) return toAdapterFailure(makeStatusFailure(answer.status));
	const { bytes, contentType, creatorId } = answer.value;
	if (bytes.byteLength > maxBytes) return { ok: false, failure: 'UNSUPPORTED' };
	return { ok: true, value: { bytes, contentType, creatorId } };
}

// The chats whose last message came after the date, in Graph's order, newest first, and those without
// a last message.
function toChatActivities(
	answer: GraphAnswer<readonly ChatWithLastMessage[]>,
	since: Date
): AdapterResult<readonly ChatActivity[]> {
	if (!('value' in answer)) return toAdapterFailure(makeStatusFailure(answer.status));
	const activities = answer.value.map(({ chat, lastMessage }) => ({
		chatId: chat.id,
		lastMessageAt: lastMessage?.createdAt ?? null
	}));
	return {
		ok: true,
		value: activities.filter(({ lastMessageAt }) => lastMessageAt === null || lastMessageAt > since)
	};
}

function toChatMembers(answer: GraphAnswer<ChatWithMembers>): AdapterResult<ChatMembers> {
	if (!('value' in answer)) return toAdapterFailure(makeStatusFailure(answer.status));
	const { chat, members } = answer.value;
	return {
		ok: true,
		value: {
			chatType: chat.chatType,
			topic: makeShownName(chat.topic ?? '') || null,
			// The runs listed a member as an owner and a guest account as a guest (feasibility study,
			// §8.4, E5, and §8.5, I5): the role each member took when they joined the chat.
			members: members.map((user) => ({
				tenantId: user.tenantId,
				teamsUserId: user.id,
				displayName: makeShownName(user.displayName),
				email: user.email,
				roles: [chat.guestIds.includes(user.id) ? 'guest' : 'owner']
			}))
		}
	};
}

// A refused creation reads as the Graph adapter reads it, a 403 as a quota, and a refused renewal
// as any other call.
function toSubscription(
	answer: GraphAnswer<SimulatedSubscription>,
	readFailure: FailureReading
): AdapterResult<Subscription> {
	if (!('value' in answer)) return readFailure(makeStatusFailure(answer.status));
	return {
		ok: true,
		value: { id: answer.value.id, expiresAt: new Date(answer.value.expirationDateTime) }
	};
}

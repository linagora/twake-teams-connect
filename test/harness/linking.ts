import { DEFAULT_LANGUAGE } from '../../src/i18n/languages.js';
import { followRedirect, makeSubmissionUrl, readForm, visit, type Page } from './browser.js';
import {
	FIRST_MESSAGE_STARTS,
	LANGUAGES,
	LINK_CONFIRMATION_STARTS,
	READY_SIGN_IN_URLS_STARTS,
	TENANT_ADDED_STARTS,
	TENANTS_BEING_PREPARED_STARTS,
	type Language
} from './languages.js';
import type { Invite, TimelineMessage } from './matrix-user.js';
import type { InternalUser, Stack } from './stack.js';
import { waitForValue } from './wait.js';

// What the linking helpers need of a running bridge: the bridge suite's stack, or a bridge of the
// platform. The bot confirms a link in the bridge's language, French when it names none.
export type LinkingBridge = Pick<
	Stack,
	'logGuard' | 'simulator' | 'botUserId' | 'openDirectChat' | 'waitForAnswer'
> & { readonly bridgeLanguage?: Language };

export interface SignInUrls {
	readonly roomId: string;
	// Each tenant's sign-in URL by tenant name, in the order of the bot's notice.
	readonly urls: ReadonlyMap<string, string>;
	// The bot's whole answer.
	readonly answer: string;
}

// Follows a sign-in URL to the simulator's page, signs in there with the address, and returns the
// page of the bridge's callback. The state, the code and the tokens join the canaries.
export async function signIn(
	stack: LinkingBridge,
	url: string,
	email: string,
	atTenantId: string | null = null
): Promise<Page> {
	return completeSignIn(stack, await startSignIn(stack, url, email, atTenantId));
}

// Signs in on the simulator's page and returns the callback URL the page sends the browser to.
export async function startSignIn(
	stack: LinkingBridge,
	url: string,
	email: string,
	// Another tenant's sign-in page than the URL's, as someone who edits the address would reach.
	atTenantId: string | null = null
): Promise<URL> {
	const answer = await submitSignIn(url, email, atTenantId);
	if (answer.location === null)
		throw new Error(`No redirect, but ${answer.status}: ${answer.html}`);
	const callback = answer.location;
	for (const name of ['state', 'code']) {
		stack.logGuard.addCanary(callback.searchParams.get(name) ?? '');
	}
	return callback;
}

// Follows a sign-in URL to the simulator's page and gives the address there: the page's answer,
// which sends the browser to the bridge's callback when the page takes the account.
export async function submitSignIn(
	url: string,
	email: string,
	atTenantId: string | null = null
): Promise<Page> {
	const authorize = await followRedirect(url);
	if (atTenantId !== null) {
		authorize.pathname = authorize.pathname.replace(/^\/[^/]+\//, `/${atTenantId}/`);
	}
	const form = readForm((await visit(authorize)).html, authorize);
	return visit(makeSubmissionUrl(form, { login: email }));
}

export async function completeSignIn(
	stack: LinkingBridge,
	callback: URL,
	headers: Readonly<Record<string, string>> = {}
): Promise<Page> {
	const page = await visit(callback, headers);
	await hideIssuedTokens(stack);
	return page;
}

// Every token and validation token the simulator issued joins the canaries.
export async function hideIssuedTokens(stack: LinkingBridge): Promise<void> {
	for (const token of await stack.simulator.listIssuedTokens()) stack.logGuard.addCanary(token);
}

// What the bridge bot writes on its own to offer sign-in URLs, in a chat the user has with it, when
// the bridge starts and the user has a tenant to link (#37): its first message, its message of the
// tenants added, and, once the access to a tenant is being prepared (#386), its message that the
// account there is ready and the one that the access is being prepared, in the language of the
// person it writes to, which the helper does not know. No command asks for it, and none gets it as
// its answer.
const SIGN_IN_OFFERS = LANGUAGES.flatMap((language) => [
	FIRST_MESSAGE_STARTS[language],
	TENANT_ADDED_STARTS[language],
	READY_SIGN_IN_URLS_STARTS[language],
	TENANTS_BEING_PREPARED_STARTS[language]
]);

// The bridge bot's messages in the room, but for the offers it writes on its own.
export async function fetchBotAnswers(
	stack: LinkingBridge,
	user: Pick<InternalUser, 'matrix'>,
	roomId: string
): Promise<TimelineMessage[]> {
	const messages = await user.matrix.fetchMessages(roomId, stack.botUserId);
	return messages.filter(({ body }) => !SIGN_IN_OFFERS.some((offer) => offer.test(body ?? '')));
}

// Sends a message to the bridge bot and returns its answer: the bot's next message in the room, but
// for the sign-in offers it may write there meanwhile, which a restart brings.
export async function askBot(
	stack: LinkingBridge,
	user: Pick<InternalUser, 'matrix'>,
	roomId: string,
	text: string
): Promise<string> {
	const before = (await fetchBotAnswers(stack, user, roomId)).length;
	await user.matrix.sendText(roomId, text);
	const answer = await waitForValue(
		async () => (await fetchBotAnswers(stack, user, roomId))[before] ?? null,
		`the bridge bot's answer to ${text}`
	);
	return answer.body ?? '';
}

// The bridge bot's nth message in the room that matches.
export async function waitForBotMessage(
	stack: LinkingBridge,
	user: InternalUser,
	roomId: string,
	pattern: RegExp,
	nth = 1
): Promise<TimelineMessage> {
	return waitForValue(
		async () => {
			const messages = await user.matrix.fetchMessages(roomId, stack.botUserId);
			return messages.filter((message) => pattern.test(message.body ?? ''))[nth - 1] ?? null;
		},
		`the bridge bot's message ${String(pattern)}`
	);
}

// The direct chats the bridge bot opened with the user and invited them to, which they have not
// joined: those of the user's own making, which the bot joined, are none of them.
export async function fetchBotInvites(
	stack: Pick<LinkingBridge, 'botUserId'>,
	user: InternalUser
): Promise<Invite[]> {
	return (await user.matrix.fetchInvites()).filter(
		({ inviter, isDirect }) => inviter === stack.botUserId && isDirect
	);
}

// Joins the direct chat the bridge bot opens with the user on its own, once it invites them, and
// returns it.
export async function joinBotChat(
	stack: Pick<LinkingBridge, 'botUserId'>,
	user: InternalUser
): Promise<string> {
	const invite = await waitForValue(
		async () => (await fetchBotInvites(stack, user))[0] ?? null,
		"the bridge bot's invite to a direct chat"
	);
	await user.matrix.joinRoom(invite.roomId);
	return invite.roomId;
}

// The bridge bot's message at a link's break, which carries a sign-in URL for its tenant.
export const LINK_BROKEN_NOTICE = /^Votre liaison avec .+ est rompue/;

// Relinks the user's broken link, in the partner tenant unless another is given, through the sign-in
// URL of the bridge bot's message at the break.
export async function relinkFromNotice(
	stack: Stack,
	user: InternalUser,
	notice: TimelineMessage,
	tenantName: string = stack.teams.partner.name
): Promise<Page> {
	const url = readSignInUrls(stack, notice.body).get(tenantName) ?? '';
	return signIn(stack, url, user.entry.email);
}

// Sends link to the bridge bot in a new direct chat, and returns the chat, the sign-in URLs and the
// bot's whole answer.
export async function requestSignInUrls(
	stack: LinkingBridge,
	user: InternalUser
): Promise<SignInUrls> {
	const roomId = await stack.openDirectChat(user.matrix);
	await user.matrix.sendText(roomId, 'link');
	const answer = await stack.waitForAnswer(user.matrix, roomId);
	return { roomId, urls: readSignInUrls(stack, answer.body), answer: answer.body ?? '' };
}

// The sign-in URLs of a notice by tenant name, one per line as "• <tenant> : <URL>", which French
// writes with a space before its colon and the other languages without. Each URL's token joins the
// canaries: no log line may hold it.
export function readSignInUrls(stack: LinkingBridge, body: string | null): Map<string, string> {
	const urls = new Map(
		[...(body ?? '').matchAll(/^• (.+?) ?: (\S+)$/gm)].map(([, tenant = '', url = '']) => [
			tenant,
			url
		])
	);
	for (const url of urls.values()) {
		stack.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
	}
	return urls;
}

// Links the user's account in the tenant through its sign-in URL, and returns the direct chat
// where the bridge bot confirmed it.
export async function linkAccount(
	stack: LinkingBridge,
	user: InternalUser,
	tenantName: string
): Promise<string> {
	const { roomId, urls } = await requestSignInUrls(stack, user);
	await signIn(stack, urls.get(tenantName) ?? '', user.entry.email);
	await waitForBotMessage(
		stack,
		user,
		roomId,
		LINK_CONFIRMATION_STARTS[stack.bridgeLanguage ?? DEFAULT_LANGUAGE]
	);
	return roomId;
}

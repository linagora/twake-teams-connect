import { followRedirect, makeSubmissionUrl, readForm, visit, type Page } from './browser.js';
import type { TimelineMessage } from './matrix-user.js';
import type { InternalUser, Stack } from './stack.js';
import { waitForValue } from './wait.js';

// What the linking helpers need of a running bridge: the bridge suite's stack, or a bridge of the
// platform.
export type LinkingBridge = Pick<
	Stack,
	'logGuard' | 'simulator' | 'botUserId' | 'openDirectChat' | 'waitForAnswer'
>;

export interface SignInUrls {
	readonly roomId: string;
	// Each tenant's sign-in URL by tenant name, in the order of the bot's notice.
	readonly urls: ReadonlyMap<string, string>;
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

export async function completeSignIn(stack: LinkingBridge, callback: URL): Promise<Page> {
	const page = await visit(callback);
	await hideIssuedTokens(stack);
	return page;
}

// Every token and validation token the simulator issued joins the canaries.
export async function hideIssuedTokens(stack: LinkingBridge): Promise<void> {
	for (const token of await stack.simulator.listIssuedTokens()) stack.logGuard.addCanary(token);
}

// Sends a message to the bridge bot and returns its answer: the bot's next message in the room.
export async function askBot(
	stack: LinkingBridge,
	user: InternalUser,
	roomId: string,
	text: string
): Promise<string> {
	const before = (await user.matrix.fetchMessages(roomId, stack.botUserId)).length;
	await user.matrix.sendText(roomId, text);
	const answer = await waitForValue(
		async () => (await user.matrix.fetchMessages(roomId, stack.botUserId))[before] ?? null,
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

// The bridge bot's message at a link's break, which carries a sign-in URL for its tenant.
export const LINK_BROKEN_NOTICE = /^Votre liaison avec .+ est rompue/;

// Relinks the user's broken link in the partner tenant through the sign-in URL of the bridge bot's
// message at the break.
export async function relinkFromNotice(
	stack: Stack,
	user: InternalUser,
	notice: TimelineMessage
): Promise<Page> {
	const url = readSignInUrls(stack, notice.body).get(stack.teams.partner.name) ?? '';
	return signIn(stack, url, user.entry.email);
}

// Sends link to the bridge bot in a new direct chat, and returns the chat and the sign-in URLs.
export async function requestSignInUrls(
	stack: LinkingBridge,
	user: InternalUser
): Promise<SignInUrls> {
	const roomId = await stack.openDirectChat(user.matrix);
	await user.matrix.sendText(roomId, 'link');
	const answer = await stack.waitForAnswer(user.matrix, roomId);
	return { roomId, urls: readSignInUrls(stack, answer.body) };
}

// The sign-in URLs of a notice by tenant name, one per line as "• <tenant> : <URL>". Each URL's
// token joins the canaries: no log line may hold it.
export function readSignInUrls(stack: LinkingBridge, body: string | null): Map<string, string> {
	const urls = new Map(
		[...(body ?? '').matchAll(/^• (.+) : (\S+)$/gm)].map(([, tenant = '', url = '']) => [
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
	await waitForBotMessage(stack, user, roomId, /^Liaison établie/);
	return roomId;
}

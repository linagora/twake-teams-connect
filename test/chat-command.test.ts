import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { MAX_CHAT_ADDRESSES } from '../src/modules/chat-request/command.js';
import { CHAT_USAGE, makeOpenedAnswer, makeUnsupportedAnswer } from './harness/chat-answers.js';
import { askBot, linkAccount } from './harness/linking.js';
import { parseLogLines, type LogLine } from './harness/log-guard.js';
import { fetchMetric } from './harness/metrics.js';
import { fetchChatRequests } from './harness/postgres.js';
import {
	linkGuestWithSubscription,
	waitForInvite,
	waitForMessages
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import { waitForSubscription } from './harness/subscriptions.js';
import type { TestTenant } from './harness/teams.js';
import { waitForValue } from './harness/wait.js';

// A Teams member without a link, whom their address names in their tenant. The display name is a
// canary: no log line holds it.
interface TeamsMember {
	readonly id: string;
	readonly email: string;
	readonly displayName: string;
}

async function addTeamsMember(
	stack: Stack,
	tenant: TestTenant,
	name: string
): Promise<TeamsMember> {
	const displayName = `${name} ${stack.logGuard.makeCanary()}`;
	const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@${tenant.emailDomain}`;
	const id = await stack.simulator.addUser(tenant.id, email, 'Member', [], displayName);
	return { id, email, displayName };
}

const RATE_LIMITED_METRIC = 'teams_connect_teams_rate_limited_total';
const RETRIES_METRIC = 'teams_connect_teams_retries_total';

// When pino stamped the bridge's log line.
function computeLogTimeMs(line: LogLine | undefined): number {
	return typeof line?.['time'] === 'string' ? Date.parse(line['time']) : Number.NaN;
}

describe('the chat command', () => {
	const stack = useStack({
		internalUsers: ['iris', 'jade', 'kim', 'lea', 'mia', 'noa', 'owen', 'pia', 'rosa']
	});
	// A fault a test left behind befalls no later test.
	afterEach(async () => {
		await stack().simulator.clearFaults();
	});

	it('opens the chat once the wait Teams asks for is over, when Teams throttles its creation', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'pia');
		const quentin = await addTeamsMember(stack(), stack().teams.partner, 'Quentin');
		const { metricsUrl } = stack().bridge;
		const labels = { operation: 'createChat' };
		const rateLimited = (await fetchMetric(metricsUrl, RATE_LIMITED_METRIC, labels)) ?? 0;
		const retries = (await fetchMetric(metricsUrl, RETRIES_METRIC, labels)) ?? 0;
		await stack().simulator.scriptFaults('createChat', [
			{ kind: 'rate_limited', retryAfterSeconds: 2 }
		]);

		const answer = await askBot(stack(), guest.user, guest.roomId, `chat ${quentin.email}`);

		expect(answer).toBe(makeOpenedAnswer(quentin.email));
		const lines = parseLogLines(stack().bridge.process);
		const postponed = lines.find(
			(line) => line['msg'] === 'chat request postponed' && line['reason'] === 'create RATE_LIMITED'
		);
		const answered = lines.find(
			(line) =>
				line['msg'] === 'chat request answered' && line['requestId'] === postponed?.['requestId']
		);
		expect(postponed).toMatchObject({ attempts: 1, delayMs: 2_000 });
		expect(computeLogTimeMs(answered) - computeLogTimeMs(postponed)).toBeGreaterThanOrEqual(2_000);
		expect(await fetchMetric(metricsUrl, RATE_LIMITED_METRIC, labels)).toBe(rateLimited + 1);
		expect(await fetchMetric(metricsUrl, RETRIES_METRIC, labels)).toBe(retries + 1);
	});

	it("opens a 1:1 Teams chat with a partner their address names, in a portal room where the internal user's first message reaches them, and gives the same back when asked again", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'iris');
		const erin = await addTeamsMember(stack(), stack().teams.partner, 'Erin');
		const text = `Bonjour ${stack().logGuard.makeCanary()}`;

		const answer = await askBot(stack(), guest.user, guest.roomId, `chat ${erin.email}`);
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		await guest.user.matrix.sendText(invite.roomId, text);
		const again = await askBot(stack(), guest.user, guest.roomId, `chat ${erin.email}`);

		expect(answer).toBe(makeOpenedAnswer(erin.email));
		expect(again).toBe(makeOpenedAnswer(erin.email));
		expect(invite.isDirect).toBe(true);
		expect(await guest.user.matrix.fetchRoomName(invite.roomId)).toBe(
			`${erin.displayName} (Teams)`
		);
		expect(await guest.user.matrix.fetchInvites()).toEqual([]);
		const chats = await stack().simulator.listChatsOf(erin.id);
		expect(
			chats.map(({ chatType, memberIds }) => ({ chatType, memberIds: [...memberIds].sort() }))
		).toEqual([{ chatType: 'oneOnOne', memberIds: [guest.teamsUserId, erin.id].sort() }]);
		const [chat] = chats;
		const sent = await waitForValue(async () => {
			const messages = await stack().simulator.listMessages(chat?.id ?? '');
			return messages.find(({ fromId }) => fromId === guest.teamsUserId) ?? null;
		}, "the internal user's message in Teams");
		expect(sent.body.content).toContain(text);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('finds a Teams user who wrote to the internal user by the address Teams lists for them, and gives back their 1:1 and its portal room', async () => {
		const mia = await stack().registerInternalUser('mia');
		const { home } = stack().teams;
		const memberId = await stack().simulator.addUser(home.id, mia.entry.email, 'Member', []);
		const roomId = await linkAccount(stack(), mia, home.name);
		await waitForSubscription(stack(), memberId);
		const grace = await addTeamsMember(stack(), home, 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, memberId]);
		await stack().simulator.postMessage(
			chat.id,
			grace.id,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		const linked = { user: mia, teamsUserId: memberId, roomId };
		const invite = await waitForInvite(linked);
		await mia.matrix.joinRoom(invite.roomId);
		await waitForMessages(linked, invite);
		const typed = grace.email.toUpperCase();

		const answer = await askBot(stack(), mia, roomId, `chat ${typed}`);

		expect(answer).toBe(makeOpenedAnswer(typed));
		expect((await stack().simulator.listChatsOf(grace.id)).map(({ id }) => id)).toEqual([chat.id]);
		expect(await mia.matrix.fetchInvites()).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("names a guest of the link's tenant who wrote to the internal user by their Teams user id, which their address is not, with the role guest", async () => {
		const owen = await stack().registerInternalUser('owen');
		const { home } = stack().teams;
		const memberId = await stack().simulator.addUser(home.id, owen.entry.email, 'Member', []);
		const roomId = await linkAccount(stack(), owen, home.name);
		await waitForSubscription(stack(), memberId);
		// A B2B guest's user principal name holds #EXT#: create chat finds them by id only.
		const paula = `paula-${randomUUID().slice(0, 8)}@example.org`;
		const paulaId = await stack().simulator.addUser(home.id, paula, 'Guest', []);
		const chat = await stack().simulator.createChat('oneOnOne', [paulaId, memberId]);
		await stack().simulator.postMessage(
			chat.id,
			paulaId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		const linked = { user: owen, teamsUserId: memberId, roomId };
		const invite = await waitForInvite(linked);
		await owen.matrix.joinRoom(invite.roomId);
		await waitForMessages(linked, invite);

		const answer = await askBot(stack(), owen, roomId, `chat ${paula}`);

		expect(answer).toBe(makeOpenedAnswer(paula));
		expect((await stack().simulator.listChatsOf(paulaId)).map(({ id }) => id)).toEqual([chat.id]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that it cannot open the chat, with the advice to start it from Teams, for an address in no domain of a partner tenant of a guest link, even that of one of its members', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'jade');
		const { home, partner } = stack().teams;
		// A member of the partner tenant whose address is in none of its domains: Teams would find
		// them, the domain alone keeps the request from the worker.
		const outsider = `olga-${randomUUID().slice(0, 8)}@example.org`;
		const outsiderId = await stack().simulator.addUser(partner.id, outsider, 'Member', []);
		const addresses = [
			`nobody-${randomUUID().slice(0, 8)}@${partner.emailDomain}`,
			outsider,
			`someone-${randomUUID().slice(0, 8)}@${home.emailDomain}`
		];

		const answers = [];
		for (const address of addresses) {
			answers.push(await askBot(stack(), guest.user, guest.roomId, `chat ${address}`));
		}

		expect(answers).toEqual(addresses.map(makeUnsupportedAnswer));
		expect(await guest.user.matrix.fetchInvites()).toEqual([]);
		expect(await stack().simulator.listChatsOf(outsiderId)).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that it cannot open the chat, with the advice to start it from Teams, when Teams refuses the account, and creates nothing', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'rosa');
		const sam = await addTeamsMember(stack(), stack().teams.partner, 'Sam');
		await stack().simulator.scriptFaults('createChat', [{ kind: 'forbidden' }]);

		const answer = await askBot(stack(), guest.user, guest.roomId, `chat ${sam.email}`);

		expect(answer).toBe(makeUnsupportedAnswer(sam.email));
		expect(await stack().simulator.listChatsOf(sam.id)).toEqual([]);
		expect(await guest.user.matrix.fetchInvites()).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that it cannot open the chat with a colleague in the home tenant whom no link saw, to an internal user whose link there is licensed', async () => {
		const noa = await stack().registerInternalUser('noa');
		const { home } = stack().teams;
		await stack().simulator.addUser(home.id, noa.entry.email, 'Member', []);
		const roomId = await linkAccount(stack(), noa, home.name);
		const hugo = await addTeamsMember(stack(), home, 'Hugo');

		const answer = await askBot(stack(), noa, roomId, `chat ${hugo.email}`);

		expect(answer).toBe(makeUnsupportedAnswer(hugo.email));
		expect(await stack().simulator.listChatsOf(hugo.id)).toEqual([]);
	});

	it('answers chat from an internal user without a link that they have none', async () => {
		const lea = await stack().registerInternalUser('lea');
		const roomId = await stack().openDirectChat(lea.matrix);
		const { partner } = stack().teams;

		const answer = await askBot(stack(), lea, roomId, `chat someone@${partner.emailDomain}`);

		expect(answer).toBe('Vous n’avez aucune liaison.');
	});

	it('answers chat without an address, with one that is none among several, or with more addresses than it takes, with how to use it, and keeps no request', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'kim');
		const { partner } = stack().teams;
		const tooMany = Array.from(
			{ length: MAX_CHAT_ADDRESSES + 1 },
			(_, index) => `person${String(index)}@${partner.emailDomain}`
		);

		const answers = [];
		for (const command of [
			'chat',
			'chat not-an-address',
			`chat a@${partner.emailDomain} not-an-address`,
			`chat ${tooMany.join(' ')}`
		]) {
			answers.push(await askBot(stack(), guest.user, guest.roomId, command));
		}

		expect(answers).toEqual([CHAT_USAGE, CHAT_USAGE, CHAT_USAGE, CHAT_USAGE]);
		expect(await fetchChatRequests(stack().databaseUrl, guest.user.matrix.userId)).toEqual([]);
	});
});

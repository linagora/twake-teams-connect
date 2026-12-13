import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import type { ErrorReport, FakeSentry } from './harness/fake-sentry.js';
import {
	askBot,
	hideIssuedTokens,
	LINK_BROKEN_NOTICE,
	requestSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	type StartedChat
} from './harness/portal-rooms.js';
import { fetchLinkId } from './harness/postgres.js';
import { getSentry, useStack, type Stack } from './harness/stack.js';
import { waitForValue } from './harness/wait.js';

// Time for a report to reach Sentry, had the bridge sent one.
const SETTLING_MS = 3_000;

const REJECTED_TYPE = 'BridgeCredentialsRejectedError';

describe('the alerts', () => {
	const stack = useStack({ internalUsers: ['ada', 'ben', 'cleo'], sentry: true });
	afterEach(async () => {
		await stack().simulator.setClientRejected(false);
		await hideIssuedTokens(stack());
	});

	it('raise none when a link breaks', async () => {
		const { guest, teamsUser, chat } = await startBridgedChat(stack(), 'ada', 'Carl');
		const sentry = getSentry(stack());
		const before = sentry.listErrorReports().length;
		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>meanwhile</p>');
		await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);
		await sleep(SETTLING_MS);

		expect(sentry.listErrorReports()).toHaveLength(before);
	});

	it("raise one when a refresh meets Microsoft's rejection of the bridge's own credentials, which breaks no link", async () => {
		const { guest, teamsUser, chat } = await startBridgedChat(stack(), 'ben', 'Dina');
		const linkId = await fetchLinkId(stack().databaseUrl, guest.teamsUserId);
		await stack().simulator.setClientRejected(true);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>meanwhile</p>');
		const report = await waitForRejection(getSentry(stack()), (tags) => tags['linkId'] === linkId);
		await stack().simulator.setClientRejected(false);

		expect(report.type).toBe(REJECTED_TYPE);
		expect(await askBot(stack(), guest.user, guest.roomId, 'status')).toContain(': active');
		expectNoSecretIn(stack(), await listReportLines(stack()));
	});

	it("raise one when a sign-in meets Microsoft's rejection of the bridge's own credentials, whose page asks to come back later", async () => {
		const cleo = await stack().registerInternalUser('cleo');
		const { home } = stack().teams;
		await stack().simulator.addUser(home.id, cleo.entry.email, 'Member');
		const { urls } = await requestSignInUrls(stack(), cleo);
		await stack().simulator.setClientRejected(true);
		const page = await signIn(stack(), urls.get(home.name) ?? '', cleo.entry.email);
		const report = await waitForRejection(
			getSentry(stack()),
			(tags) => tags['tenantId'] === home.id && tags['linkId'] === undefined
		);

		expect(report.type).toBe(REJECTED_TYPE);
		expect(page.status).toBe(500);
		expect(page.html).toMatch(/Rouvrez l’adresse de connexion dans quelques minutes/);
		expectNoSecretIn(stack(), await listReportLines(stack()));
	});
});

// A chat whose first message crossed: the inbox's pass that kept the access it refreshed for the
// chat's creation is over, and the next notification comes in a pass that refreshes it again.
async function startBridgedChat(
	running: Stack,
	internalUser: string,
	teamsUserName: string
): Promise<StartedChat> {
	const started = await startChat(running, internalUser, teamsUserName);
	await running.simulator.postMessage(started.chat.id, started.teamsUser.id, '<p>before</p>');
	await waitForContents(started.guest, await joinPortalRoom(started.guest), 1);
	return started;
}

// The report of the rejection whose ids match: other links' refreshes may meet it meanwhile.
function waitForRejection(
	sentry: FakeSentry,
	matches: (tags: ErrorReport['tags']) => boolean
): Promise<ErrorReport> {
	return waitForValue(
		async () =>
			sentry
				.listErrorReports()
				.find((report) => report.type === REJECTED_TYPE && matches(report.tags)) ?? null,
		'the alert'
	);
}

// Every line Sentry got, once the tokens the simulator issued so far joined the canaries.
async function listReportLines(running: Stack): Promise<string[]> {
	await hideIssuedTokens(running);
	return getSentry(running).envelopes.flatMap((envelope) => envelope.split('\n'));
}

function expectNoSecretIn(running: Stack, reportLines: readonly string[]): void {
	expect(running.logGuard.findViolations({ stdout: [], stderr: reportLines })).toEqual([]);
}

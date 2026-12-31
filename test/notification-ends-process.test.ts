import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import { joinPortalRoom, startChat, waitForContents } from './harness/portal-rooms.js';
import { fetchInboxEntries, fetchLinkId, withLinkHeld } from './harness/postgres.js';
import { useStack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

// Few enough runs for a test to end the process during each of them.
const RETRY_ATTEMPTS = 3;

describe('a notification whose handling ends the process', () => {
	const stack = useStack({
		internalUsers: ['ines'],
		env: { TEAMS_RETRY_ATTEMPTS: String(RETRY_ATTEMPTS) }
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('ends failed, without another run of its work, once as many runs as the retry bounds allow ended with the process, and lets the next message of its chat cross', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ines', 'Jules');
		const makeText = (): string => stack().logGuard.makeCanary();
		const [first, killer, next] = [makeText(), makeText(), makeText()];
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${first}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const { databaseUrl } = stack();
		const linkId = await fetchLinkId(databaseUrl, guest.teamsUserId);
		if (linkId === null) throw new Error('The guest has no link');

		// While the test holds the link's turn to refresh, each run waits for it right after it is
		// counted, before it asks Microsoft anything: the refresh tokens that Microsoft issues, which a kill
		// would leave unknown to the simulator once it takes up what a stop saved, stay what they are.
		const posted = await withLinkHeld(databaseUrl, linkId, async () => {
			expect(await stack().stopBridge()).toBe(0);
			await stack().startBridgeAgain();
			const message = await stack().simulator.postMessage(
				chat.id,
				teamsUser.id,
				`<p>${killer}</p>`
			);
			for (let run = 1; run <= RETRY_ATTEMPTS; run += 1) {
				await waitUntil(
					async () =>
						(await fetchInboxEntries(databaseUrl, message.messageId))[0]?.interruptedRuns === run,
					`run ${run} to be counted before its work`
				);
				await stack().killBridge();
				await stack().startBridgeAgain();
			}
			return message;
		});
		const failed = await waitForLogLine(stack(), posted.messageId, 'notification failed');
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${next}</p>`);
		const contents = await waitForContents(guest, room, 2);

		expect(failed).toMatchObject({
			outcome: 'failed',
			reason: 'handling ended the process',
			attempts: RETRY_ATTEMPTS
		});
		expect(await fetchInboxEntries(databaseUrl, posted.messageId)).toEqual([
			{ state: 'failed', attempts: 0, interruptedRuns: RETRY_ATTEMPTS }
		]);
		expect(contents.map(({ content }) => content['body'])).toEqual([first, next]);
	}, 180_000);
});

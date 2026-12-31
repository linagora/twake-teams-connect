import { randomUUID } from 'node:crypto';
import { describe, expect, inject, it } from 'vitest';

import { makeStandaloneEnv, startBridge } from './harness/bridge-process.js';
import { LogGuard } from './harness/log-guard.js';
import {
	createDatabase,
	fetchChatRequests,
	fetchLinkPeriods,
	fetchMemberChanges,
	isOpeningNoticeDue,
	migrateUpTo,
	saveOlderChatRequest,
	saveOlderLink,
	saveOlderMemberChange,
	savePortalRoom
} from './harness/postgres.js';
import { findFreePort } from './harness/service-process.js';
import { isLive } from './harness/stack.js';
import { makeTeamsEnv, makeTestTeams } from './harness/teams.js';
import { waitUntil } from './harness/wait.js';

describe('the migrations', () => {
	it('let two bridges started together on an empty database both migrate it and run', async () => {
		const env = makeStandaloneEnv(await createDatabase(inject('postgresAdminUrl')));
		const bridges = await Promise.all([
			startBridge(env, await findFreePort()),
			startBridge(env, await findFreePort())
		]);

		for (const bridge of bridges) {
			await waitUntil(() => isLive(bridge.httpUrl), 'both bridges to be live');
		}
		const exitCodes = await Promise.all(bridges.map((bridge) => bridge.process.stop()));

		expect(exitCodes).toEqual([0, 0]);
		const logGuard = new LogGuard();
		expect(bridges.flatMap((bridge) => logGuard.findViolations(bridge.process))).toEqual([]);
	});

	it('leave the portal rooms that a build before the opening notice records, before or during a rollout, without the notice, which would come after their messages', async () => {
		const url = await createDatabase(inject('postgresAdminUrl'));
		await migrateUpTo(url, '0020_portal_room_history');
		await savePortalRoom(url, 'chat-before', '!before:localhost');

		const bridge = await startBridge(makeStandaloneEnv(url), await findFreePort());
		await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to be live');
		await bridge.process.stop();
		await savePortalRoom(url, 'chat-during', '!during:localhost');

		expect(await isOpeningNoticeDue(url, 'chat-before')).toBe(false);
		expect(await isOpeningNoticeDue(url, 'chat-during')).toBe(false);
	});

	it('open a period for each link a build before the link periods made, from the time it was made', async () => {
		const url = await createDatabase(inject('postgresAdminUrl'));
		await migrateUpTo(url, '0025_homeserver_outbox_pending_rooms');
		// The allowlist still allows the link, which the bridge's start then keeps.
		const teams = makeTestTeams(['alice']);
		const [entry] = teams.allowlist;
		if (entry === undefined) throw new Error('No allowlist entry');
		const link = {
			matrixUserId: entry.matrixUserId,
			tenantId: teams.partner.id,
			teamsUserId: randomUUID(),
			linkedAt: new Date('2026-11-02T08:00:00Z')
		};
		const linkId = await saveOlderLink(url, link, teams.encryptionKey);

		const bridge = await startBridge(
			{ ...makeStandaloneEnv(url), ...makeTeamsEnv(teams) },
			await findFreePort()
		);
		await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to be live');
		await bridge.process.stop();

		expect(await fetchLinkPeriods(url, link.matrixUserId)).toEqual([
			{
				id: expect.any(String),
				linkId,
				tenantId: link.tenantId,
				startedAt: link.linkedAt,
				endedAt: null
			}
		]);
	});

	it('keep the address of a chat request that a build before group chats left waiting, as the only one of its list', async () => {
		const url = await createDatabase(inject('postgresAdminUrl'));
		await migrateUpTo(url, '0031_person_languages');
		const teams = makeTestTeams(['alice']);
		const [entry] = teams.allowlist;
		if (entry === undefined) throw new Error('No allowlist entry');
		const linkId = await saveOlderLink(
			url,
			{
				matrixUserId: entry.matrixUserId,
				tenantId: teams.partner.id,
				teamsUserId: randomUUID(),
				linkedAt: new Date('2026-11-02T08:00:00Z')
			},
			teams.encryptionKey
		);
		await saveOlderChatRequest(url, {
			linkId,
			matrixUserId: entry.matrixUserId,
			roomId: '!direct:localhost',
			email: 'erin@partner.example'
		});

		const bridge = await startBridge(
			{ ...makeStandaloneEnv(url), ...makeTeamsEnv(teams) },
			await findFreePort()
		);
		await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to be live');
		await bridge.process.stop();

		expect(await fetchChatRequests(url, entry.matrixUserId)).toEqual([
			{ emails: ['erin@partner.example'], teamsChatId: null }
		]);
	});

	it('keep the invite that a build before the add command left waiting in a chat’s member changes, which names a Matrix user and no address', async () => {
		const url = await createDatabase(inject('postgresAdminUrl'));
		await migrateUpTo(url, '0037_preparation_notices');
		await savePortalRoom(url, 'chat-waiting', '!waiting:localhost');
		const change = {
			eventId: '$invite:localhost',
			teamsChatId: 'chat-waiting',
			roomId: '!waiting:localhost',
			matrixUserId: '@alice:localhost',
			target: '@teams_paul:localhost'
		};
		await saveOlderMemberChange(url, change);

		const bridge = await startBridge(makeStandaloneEnv(url), await findFreePort());
		await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to be live');
		await bridge.process.stop();

		expect(await fetchMemberChanges(url)).toEqual([
			{ eventId: change.eventId, target: change.target, email: null, answerRoomId: null }
		]);
	});
});

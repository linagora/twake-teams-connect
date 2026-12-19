import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { hideIssuedTokens } from './harness/linking.js';
import {
	CHART_VERSION,
	linkGuest,
	startPlatformOrganization,
	type PlatformOrganization
} from './harness/platform-bridge.js';
import { PLATFORM_BRIDGE_PORTS, startPlatform, type RunningPlatform } from './harness/platform.js';
import { joinPortalRoom, waitForContents } from './harness/portal-rooms.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { startOrganizationSynapse, type OrganizationSynapse } from './harness/synapse.js';
import { waitUntil } from './harness/wait.js';

// A bridge as the admin API lists it.
interface ListedBridge {
	readonly id: string;
	readonly state: string;
	readonly running: boolean;
	readonly exitsInRow: number;
	readonly links: number | null;
}

describe("the platform's supervision of its bridges", () => {
	const organizationIds = ['org-east', 'org-west'] as const;
	const synapses: OrganizationSynapse[] = [];
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let east: PlatformOrganization;
	let west: PlatformOrganization;
	let guest: LinkedGuest | null = null;
	let platformStopped = false;

	const listBridges = async (): Promise<ReadonlyMap<string, ListedBridge>> => {
		const answer = await platform.callApi('GET', '/bridges');
		expect(answer.status).toBe(200);
		const { bridges } = answer.body as { bridges: ListedBridge[] };
		return new Map(bridges.map((bridge) => [bridge.id, bridge]));
	};
	const readText = async (url: string): Promise<{ status: number; text: string }> => {
		const answer = await fetch(url);
		return { status: answer.status, text: await answer.text() };
	};
	const findLastPid = (bridgeId: string): number => {
		const pid = platform.findBridgeStarts(bridgeId).at(-1)?.pid ?? null;
		if (pid === null) throw new Error('The bridge has no process');
		return pid;
	};
	// Kills the bridge's last process, as a crash ends it, and waits until it starts again.
	const killAndWaitForRestart = async (bridgeId: string): Promise<void> => {
		const starts = platform.findBridgeStarts(bridgeId).length;
		process.kill(findLastPid(bridgeId), 'SIGKILL');
		await waitUntil(
			async () =>
				platform.findBridgeStarts(bridgeId).length > starts &&
				(await listBridges()).get(bridgeId)?.running === true,
			'the bridge to start again',
			{ timeoutMs: 60_000 }
		);
	};

	beforeAll(async () => {
		for (const _id of organizationIds) synapses.push(await startOrganizationSynapse());
		const [eastSynapse, westSynapse] = synapses as [OrganizationSynapse, OrganizationSynapse];
		workplace = await startFakeWorkplace(
			new Map([
				['org-east', { chartVersion: CHART_VERSION, synapse: eastSynapse }],
				['org-west', { chartVersion: CHART_VERSION, synapse: westSynapse }]
			])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
		east = await startPlatformOrganization(platform, workplace, 'org-east', eastSynapse, 'ana');
		west = await startPlatformOrganization(platform, workplace, 'org-west', westSynapse, 'ben');
	}, 600_000);

	afterEach(async () => {
		if (!platformStopped) for (const { bridge } of [east, west]) await hideIssuedTokens(bridge);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		for (const synapse of synapses) await synapse.remove();
		expect(failures).toEqual([]);
	});

	it('gives its two running bridges ports of its range, none of them the same', () => {
		const ports = [east, west].flatMap(({ bridge }) => {
			const start = platform.findBridgeStarts(bridge.id).at(-1);
			return start === undefined ? [] : [start.httpPort, start.metricsPort, start.simulatorPort];
		});

		expect(ports).toHaveLength(6);
		expect(new Set(ports).size).toBe(6);
		for (const port of ports) {
			expect(port).toBeGreaterThanOrEqual(PLATFORM_BRIDGE_PORTS.from);
			expect(port).toBeLessThanOrEqual(PLATFORM_BRIDGE_PORTS.to);
		}
	});

	it("counts each bridge's links, and serves each bridge's metrics and its own on the internal listener alone", async () => {
		const { bridge, teams } = east;
		guest = await linkGuest(platform, bridge, east.entry, teams.partner);
		// A message crosses, whose text the log guard then looks for in every line that follows.
		const colleagueId = await bridge.simulator.addUser(
			teams.home.id,
			`colleague@${teams.home.emailDomain}`,
			'Member',
			[],
			'Colleague'
		);
		const chat = await bridge.simulator.createChat('oneOnOne', [colleagueId, guest.teamsUserId]);
		const text = platform.logGuard.makeCanary();
		await bridge.simulator.postMessage(chat.id, colleagueId, `<p>${text}</p>`);
		const [received] = await waitForContents(guest, await joinPortalRoom(guest), 1);
		expect(received?.content['body']).toBe(text);

		const bridges = await listBridges();
		expect(bridges.get(bridge.id)).toMatchObject({
			state: 'running',
			running: true,
			exitsInRow: 0,
			links: 1
		});
		expect(bridges.get(west.bridge.id)).toMatchObject({
			state: 'running',
			running: true,
			exitsInRow: 0,
			links: 0
		});
		expect((await platform.callApi('GET', `/bridges/${bridge.id}`)).body).toMatchObject({
			state: 'running',
			exitsInRow: 0,
			links: 1
		});
		const bridgeMetrics = await readText(`${platform.internalUrl}/bridges/${bridge.id}/metrics`);
		expect(bridgeMetrics.status).toBe(200);
		expect(bridgeMetrics.text).toContain('teams_connect_links{state="active",kind="guest"} 1');
		const platformMetrics = await readText(`${platform.internalUrl}/metrics`);
		expect(platformMetrics.status).toBe(200);
		expect(platformMetrics.text).toContain('teams_connect_platform_bridges{state="running"} 2');
		expect(platformMetrics.text).toContain('teams_connect_platform_bridges{state="failing"} 0');
		for (const path of ['/metrics', `/bridges/${bridge.id}/metrics`]) {
			expect((await fetch(`${platform.publicUrl}${path}`)).status).toBe(404);
		}
	}, 300_000);

	it('starts a killed bridge again, whose bridge bot answers again, and shows one that keeps exiting as failing, while the other runs on', async () => {
		if (guest === null) throw new Error('The link was not made');
		const { matrix } = guest.user;
		const { roomId } = guest;
		const westStarts = platform.findBridgeStarts(west.bridge.id).length;
		const countAnswers = async (): Promise<number> =>
			(await matrix.fetchMessages(roomId, east.bridge.botUserId)).filter((message) =>
				message.body?.startsWith('Commandes')
			).length;
		// Node writes on its standard error that its inspector listens, as SIGUSR1 asks.
		process.kill(findLastPid(east.bridge.id), 'SIGUSR1');
		await waitUntil(
			async () =>
				platform.findErrorOutput().some((line) => line.startsWith(`[bridge ${east.bridge.id}] `)),
			"the bridge's standard error in the platform's, with the bridge's id"
		);

		await killAndWaitForRestart(east.bridge.id);

		const answers = await countAnswers();
		await waitUntil(
			async () => {
				await matrix.sendText(roomId, 'help');
				return (await countAnswers()) > answers;
			},
			'the bridge bot to answer again',
			{ timeoutMs: 120_000, intervalMs: 5_000 }
		);
		expect((await listBridges()).get(east.bridge.id)).toMatchObject({
			state: 'running',
			exitsInRow: 1
		});

		await killAndWaitForRestart(east.bridge.id);

		const bridges = await listBridges();
		expect(bridges.get(east.bridge.id)).toMatchObject({
			state: 'failing',
			running: true,
			exitsInRow: 2
		});
		expect(bridges.get(west.bridge.id)).toMatchObject({
			state: 'running',
			running: true,
			exitsInRow: 0
		});
		expect(platform.findBridgeStarts(west.bridge.id)).toHaveLength(westStarts);
		expect(platform.findBridgeEnds(east.bridge.id).slice(-2)).toEqual([
			{ exitCode: null, signal: 'SIGKILL' },
			{ exitCode: null, signal: 'SIGKILL' }
		]);
		// The pause before each start again doubled.
		expect(
			platform
				.findBridgeLogLines(east.bridge.id, 'bridge process starting again')
				.map((line) => line['pauseMs'])
		).toEqual([1_000, 2_000]);
		const metrics = (await readText(`${platform.internalUrl}/metrics`)).text;
		expect(metrics).toContain('teams_connect_platform_bridges{state="failing"} 1');
		expect(metrics).toContain('teams_connect_platform_bridges{state="running"} 1');
		expect(metrics).toContain(
			`teams_connect_platform_bridge_restarts_total{bridge="${east.bridge.id}"} 2`
		);
		// Each process of the bridge wrote its lines into the platform's, with the bridge's id.
		await waitUntil(
			async () =>
				platform.findBridgeLogLines(east.bridge.id, 'bridge started').length ===
				platform.findBridgeStarts(east.bridge.id).length,
			"the bridge's start in the platform's lines"
		);
	}, 300_000);

	it('stops its bridges gracefully on SIGTERM, then itself, with exit code 0', async () => {
		await waitUntil(
			async () => [...(await listBridges()).values()].every((bridge) => bridge.running),
			'both bridges to run'
		);
		for (const { bridge } of [east, west]) await hideIssuedTokens(bridge);
		const ends = [east, west].map(({ bridge }) => platform.findBridgeEnds(bridge.id).length);
		platformStopped = true;

		expect(await platform.stop()).toEqual([]);

		[east, west].forEach(({ bridge }, index) => {
			expect(platform.findBridgeEnds(bridge.id).slice(ends[index])).toEqual([
				{ exitCode: 0, signal: null }
			]);
			expect(platform.findBridgeLogLines(bridge.id, 'bridge stopped').at(-1)).toMatchObject({
				exitCode: 0
			});
		});
	}, 120_000);
});

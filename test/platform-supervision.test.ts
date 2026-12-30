import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeToken } from './harness/bridge-process.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { hideIssuedTokens } from './harness/linking.js';
import {
	CHART_VERSION,
	linkGuest,
	startPlatformOrganization,
	type PlatformOrganization
} from './harness/platform-bridge.js';
import {
	BRIDGE_COMMAND,
	PLATFORM_BRIDGE_PORTS,
	startPlatform,
	type RunningPlatform
} from './harness/platform.js';
import { joinPortalRoom, waitForContents } from './harness/portal-rooms.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { startOrganizationSynapse, type OrganizationSynapse } from './harness/synapse.js';
import { waitUntil } from './harness/wait.js';

// What each bridge of these tests writes on its standard error as it starts: nothing asks a running
// one to write there.
const ERROR_LINE = 'a line on the standard error';
const WRITE_ERROR_LINE = `data:text/javascript,console.error(${JSON.stringify(ERROR_LINE)})`;

// A bridge as the admin API lists it.
interface ListedBridge {
	readonly id: string;
	readonly state: string;
	readonly running: boolean;
	readonly exitsInRow: number;
	readonly links: number | null;
}

// The bridge's checks in the platform's metrics, by name.
function findBridgeChecks(metrics: string, bridgeId: string): Readonly<Record<string, number>> {
	const sample = new RegExp(
		`^teams_connect_platform_bridge_check_passing\\{bridge="${bridgeId}",check="(\\w+)"\\} (\\d)$`,
		'gm'
	);
	return Object.fromEntries(
		[...metrics.matchAll(sample)].map(([, check = '', value]) => [check, Number(value)])
	);
}

// The metrics that Prometheus' text format would refuse: described twice, or with a sample apart
// from their description.
function findSplitMetrics(metrics: string): readonly string[] {
	const described = new Set<string>();
	const split = new Set<string>();
	let current = '';
	for (const line of metrics.split('\n')) {
		const type = /^# TYPE (\S+)/.exec(line)?.[1];
		if (type !== undefined) {
			if (described.has(type)) split.add(type);
			described.add(type);
			current = type;
			continue;
		}
		const sample = /^[^#{\s][^{\s]*/.exec(line)?.[0];
		if (sample !== undefined && !new RegExp(`^${current}(_bucket|_sum|_count)?$`).test(sample)) {
			split.add(sample);
		}
	}
	return [...split];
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
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				PLATFORM_BRIDGE_COMMAND: JSON.stringify(
					BRIDGE_COMMAND.toSpliced(1, 0, '--import', WRITE_ERROR_LINE)
				),
				PLATFORM_BRIDGE_LIVE_CHECK_SECONDS: '1'
			}
		});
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

	it("writes the standard error of each bridge into its own, with the bridge's id", () => {
		for (const { bridge } of [east, west]) {
			expect(platform.findErrorOutput()).toContain(`[bridge ${bridge.id}] ${ERROR_LINE}`);
		}
	});

	it('opens no debugger in a bridge, whichever process of its user asks for one', async () => {
		const pid = findLastPid(east.bridge.id);

		process.kill(pid, 'SIGUSR1');

		// Node says on its standard error that it opens one, or that it could not, at once.
		await sleep(2_000);
		expect(platform.findErrorOutput().filter((line) => /debugger|inspector/i.test(line))).toEqual(
			[]
		);
		expect(findLastPid(east.bridge.id)).toBe(pid);
		expect((await listBridges()).get(east.bridge.id)?.running).toBe(true);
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
		expect(platformMetrics.text).toContain('teams_connect_probe_passing{probe="ready"} 1');
		// The same answer holds every bridge's metrics, each sample with its bridge's id.
		for (const [id, links] of [
			[bridge.id, 1],
			[west.bridge.id, 0]
		] as const) {
			expect(platformMetrics.text).toContain(
				`teams_connect_links{bridge="${id}",state="active",kind="guest"} ${links}`
			);
			expect(platformMetrics.text).toMatch(
				new RegExp(`^nodejs_version_info\\{bridge="${id}",`, 'm')
			);
			expect(findBridgeChecks(platformMetrics.text, id)).toEqual({ live: 1, ready: 1, metrics: 1 });
			// An alert that watches a counter grow needs it from zero, before its first failure.
			expect(platformMetrics.text).toContain(
				`teams_connect_subscription_calls_total{bridge="${id}",operation="renew",result="credentials_rejected"} 0`
			);
		}
		expect(platformMetrics.text).toMatch(/^nodejs_version_info\{version=/m);
		expect(findSplitMetrics(platformMetrics.text)).toEqual([]);
		for (const path of ['/metrics', `/bridges/${bridge.id}/metrics`]) {
			expect((await fetch(`${platform.publicUrl}${path}`)).status).toBe(404);
		}
	}, 300_000);

	it("leaves out the metrics of a bridge that does not answer, whose checks fail, and keeps the other's", async () => {
		const frozen = findLastPid(west.bridge.id);
		process.kill(frozen, 'SIGSTOP');
		try {
			const { text } = await readText(`${platform.internalUrl}/metrics`);

			expect(findBridgeChecks(text, west.bridge.id)).toEqual({ live: 0, ready: 0, metrics: 0 });
			expect(text).not.toContain(`teams_connect_links{bridge="${west.bridge.id}"`);
			expect(findBridgeChecks(text, east.bridge.id)).toEqual({ live: 1, ready: 1, metrics: 1 });
			expect(text).toContain(`teams_connect_links{bridge="${east.bridge.id}"`);
		} finally {
			process.kill(frozen, 'SIGCONT');
		}
		await waitUntil(
			async () =>
				findBridgeChecks((await readText(`${platform.internalUrl}/metrics`)).text, west.bridge.id)[
					'metrics'
				] === 1,
			"the bridge's metrics, once it runs on"
		);
	}, 60_000);

	it('starts a killed bridge again, whose bridge bot answers again, and shows one that keeps exiting as failing, while the other runs on', async () => {
		if (guest === null) throw new Error('The link was not made');
		const { matrix } = guest.user;
		const { roomId } = guest;
		const westStarts = platform.findBridgeStarts(west.bridge.id).length;
		const countAnswers = async (): Promise<number> =>
			(await matrix.fetchMessages(roomId, east.bridge.botUserId)).filter((message) =>
				message.body?.startsWith('Commandes')
			).length;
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

	it('starts the bridges that Postgres refused as the platform started, once it answers, their checks failing until then', async () => {
		const role = `admin_${randomBytes(4).toString('hex')}`;
		const password = makeToken();
		const admin = postgres(inject('postgresAdminUrl'), { max: 1 });
		try {
			await admin.unsafe(`create role ${role} superuser nologin password '${password}'`);
			const adminUrl = new URL(inject('postgresAdminUrl'));
			adminUrl.username = role;
			adminUrl.password = password;
			await platform.restart({ PLATFORM_DATABASE_ADMIN_URL: adminUrl.toString() });
			const bridgeIds = [east.bridge.id, west.bridge.id];
			const readChecks = async (): Promise<readonly Readonly<Record<string, number>>[]> => {
				const { text } = await readText(`${platform.internalUrl}/metrics`);
				return bridgeIds.map((id) => findBridgeChecks(text, id));
			};
			await waitUntil(
				async () =>
					bridgeIds.every(
						(id) => platform.findBridgeLogLines(id, 'bridge failed to start').length > 0
					),
				'both starts to fail'
			);
			const failing = { live: 0, ready: 0, metrics: 0 };
			expect(await readChecks()).toEqual([failing, failing]);

			await admin.unsafe(`alter role ${role} login`);

			await waitUntil(
				async () => (await readChecks()).every((checks) => checks['ready'] === 1),
				'both bridges to be ready',
				{ timeoutMs: 120_000 }
			);
		} finally {
			await admin.end();
		}
	}, 240_000);

	it('ends a bridge that no longer answers, and starts it again, while the other runs on', async () => {
		const starts = platform.findBridgeStarts(west.bridge.id).length;
		const eastStarts = platform.findBridgeStarts(east.bridge.id).length;
		const stuckLines = (): number =>
			platform.findBridgeLogLines(west.bridge.id, 'bridge process stuck, ending it').length;
		const frozen = findLastPid(west.bridge.id);
		process.kill(frozen, 'SIGSTOP');
		try {
			// A bridge that the platform has not seen live yet counts as starting, for three minutes here.
			await waitUntil(async () => stuckLines() === 1, 'the platform to find the bridge stuck', {
				timeoutMs: 240_000
			});
		} finally {
			process.kill(frozen, 'SIGCONT');
		}

		await waitUntil(
			async () =>
				platform.findBridgeStarts(west.bridge.id).length === starts + 1 &&
				findBridgeChecks((await readText(`${platform.internalUrl}/metrics`)).text, west.bridge.id)[
					'ready'
				] === 1,
			'the bridge to be ready again',
			{ timeoutMs: 60_000 }
		);
		expect(platform.findBridgeStarts(east.bridge.id)).toHaveLength(eastStarts);
		expect(stuckLines()).toBe(1);
	}, 360_000);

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

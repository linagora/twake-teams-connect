import { once } from 'node:events';
import { createServer, type Server } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatformOrganization } from './harness/platform-bridge.js';
import { PLATFORM_BRIDGE_PORTS, startPlatform, type RunningPlatform } from './harness/platform.js';
import { startOrganizationSynapse, type OrganizationSynapse } from './harness/synapse.js';

const ORGANIZATION = 'org-ports';
const CHART_VERSION = '0.8.26';
// Two bridges' worth of ports, the middle one of the first three held by another program.
const RANGE = { from: PLATFORM_BRIDGE_PORTS.from, to: PLATFORM_BRIDGE_PORTS.from + 5 };
const HELD_PORT = RANGE.from + 1;
const PORT_IN_USE_RESTART = 'bridge process found a port in use, starting again on other ports';

describe("the platform's bridges' ports", () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let otherProgram: Server;

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		otherProgram = createServer();
		otherProgram.listen(HELD_PORT, '127.0.0.1');
		await once(otherProgram, 'listening');
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				PLATFORM_BRIDGE_PORTS_FROM: String(RANGE.from),
				PLATFORM_BRIDGE_PORTS_TO: String(RANGE.to)
			}
		});
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		otherProgram?.close();
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it('starts a bridge whose port another program holds again on other ports of its range, and neither its creation nor a change of its allowlist fails', async () => {
		const { bridge, entry } = await startPlatformOrganization(
			platform,
			workplace,
			ORGANIZATION,
			synapse,
			'ana'
		);

		const starts = platform.findBridgeStarts(bridge.id);
		for (const { httpPort, metricsPort, simulatorPort } of starts) {
			const ports = [httpPort, metricsPort, simulatorPort];
			expect(new Set(ports).size).toBe(3);
			for (const port of ports) {
				expect(port).toBeGreaterThanOrEqual(RANGE.from);
				expect(port).toBeLessThanOrEqual(RANGE.to);
			}
		}
		expect(starts.at(-1)).toMatchObject({
			httpPort: RANGE.from + 3,
			metricsPort: RANGE.from + 4,
			simulatorPort: RANGE.from + 5
		});
		expect(platform.findBridgeLogLines(bridge.id, PORT_IN_USE_RESTART).length).toBeGreaterThan(0);
		const user = await bridge.registerInternalUser(entry);
		const roomId = await bridge.openDirectChat(user.matrix);
		await user.matrix.sendText(roomId, 'help');
		expect((await bridge.waitForAnswer(user.matrix, roomId)).body).toMatch(/^Commandes/);
	}, 300_000);
});

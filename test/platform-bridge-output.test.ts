import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { BRIDGE_SERVICE_NAME, PLATFORM_SERVICE_NAME } from '../src/infra/logger.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { BRIDGE_COMMAND, startPlatform, type RunningPlatform } from './harness/platform.js';
import { waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-output';
// Far past what any line of a bridge holds, and past what the platform keeps of one.
const TOO_LONG = 2 * 1024 * 1024;
const KEPT_BYTES = 64 * 1024;
const FORGED = 'a line that names the platform as its service';
const LONG_ON_STDOUT = 'a log line longer than the platform keeps';
const AFTER_LONG = 'a log line after a long one';
const ERROR_LINE = 'a line of the standard error';
const WARNING = 'bridge wrote a line longer than the platform keeps';

// What a bridge that has been taken over writes before it serves anything: a line that names the
// platform as the service that wrote it, and another bridge as the one it came from; a log line
// and a line of the standard error that no sane bridge would write; and a line that is fine.
const WRITE_HOSTILE_OUTPUT = [
	`const padding = 'x'.repeat(${String(TOO_LONG)});`,
	'const lines = [',
	`{ level: 'info', service: '${PLATFORM_SERVICE_NAME}', bridge: 'another-bridge', msg: '${FORGED}' },`,
	`{ level: 'info', msg: '${LONG_ON_STDOUT}', padding },`,
	`{ level: 'info', msg: '${AFTER_LONG}' }`,
	'];',
	"process.stdout.write(lines.map((line) => JSON.stringify(line)).join('\\n') + '\\n');",
	`process.stderr.write(padding + '\\n' + '${ERROR_LINE}\\n');`
].join('\n');
const HOSTILE_COMMAND = BRIDGE_COMMAND.toSpliced(
	1,
	0,
	'--import',
	`data:text/javascript,${encodeURIComponent(WRITE_HOSTILE_OUTPUT)}`
);

describe("what the platform keeps of a bridge's output", () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId = '';

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([
				[ORGANIZATION, { chartVersion: CHART_VERSION, domain: `${ORGANIZATION}.example.com` }]
			])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { PLATFORM_BRIDGE_COMMAND: JSON.stringify(HOSTILE_COMMAND) }
		});
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: `${randomUUID().slice(0, 8)}.example.com`,
			homeserverUrl: homeserver.url,
			twakeChatUrl: 'https://chat.example.com',
			// A bridge starts its process once it has its home tenant.
			tenants: {
				home: { id: randomUUID(), name: 'Contoso Home', emailDomains: ['contoso.test'] },
				partners: []
			}
		});
		if (created.status !== 201) throw new Error(`The creation answered ${String(created.status)}`);
		bridgeId = (created.body as { id: string }).id;
		// The lines after the long ones come last on each stream, so that their warnings are written.
		await waitUntil(
			async () =>
				platform.findBridgeLogLines(bridgeId, AFTER_LONG).length > 0 &&
				platform.findErrorOutput().includes(`[bridge ${bridgeId}] ${ERROR_LINE}`),
			'the lines that follow the long ones'
		);
	}, 300_000);

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		expect(failures).toEqual([]);
	});

	it("keeps the platform's fields in a bridge's log lines the platform's, whatever the bridge writes in them", () => {
		const forged = platform.findLogLines(FORGED);

		expect(forged).toHaveLength(1);
		expect(forged[0]).toMatchObject({ service: BRIDGE_SERVICE_NAME, bridge: bridgeId });
	});

	it('drops a line of a bridge longer than it keeps, and says so without its text, and goes on with the next', () => {
		expect(platform.findLogLines(LONG_ON_STDOUT)).toEqual([]);
		expect(platform.findBridgeLogLines(bridgeId, WARNING)).toHaveLength(2);
		expect(platform.findBridgeLogLines(bridgeId, AFTER_LONG)).toHaveLength(1);
	});

	it("writes no line of a bridge's standard error past what it keeps", () => {
		const lines = platform.findErrorOutput();

		expect(lines.filter((line) => line.length > KEPT_BYTES)).toEqual([]);
		expect(lines).toContain(`[bridge ${bridgeId}] ${ERROR_LINE}`);
	});
});

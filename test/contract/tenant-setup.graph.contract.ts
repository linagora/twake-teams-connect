import { afterAll } from 'vitest';

import { BRIDGE_SERVICE_NAME, makeLogger } from '../../src/infra/logger.js';
import { AUTHORITY_URL, GRAPH_URL } from '../../src/product/graph/client.js';
import { startCallbackServer, type CallbackServer } from '../harness/sign-in-callback.js';
import { describeTenantSetupContract } from './tenant-setup.js';
import { loadGraphSetupSettings, TEST_APP_NAME } from './tenant-setup-graph-settings.js';
import { makeGraphTenantSetup, REAL_WAITS, type GraphTenantSetup } from './tenant-setup-graph.js';
import { makeTerminalPerson, openTerminal, type Keyboard } from './tenant-setup-person.js';

// The tenant setup's contract suite against Graph, run by hand in one tenant, from the settings that
// docs/setup-m365.md lists ("Run the tenant setup's contract suite against Graph"). A person signs
// in when a page of Microsoft's opens, and says what a page showed that did not take the browser back.

const loaded = loadGraphSetupSettings(process.env);
if (!loaded.ok) {
	const problems = loaded.invalid.map(({ key, problem }) => `${key}: ${problem}`).join('; ');
	throw new Error(`The settings of the run are invalid: ${problems}`);
}
const settings = loaded.value;

// The pages that a run opens, which docs/setup-m365.md lists: the run's own sign-in, the sessions', and
// the six that the cases that watch a page open.
const PLANNED_SESSION_PAGES = 2;
const PLANNED_PAGES = 8;

// The pages that a case watches are asked in a terminal of the person's own, since the run cannot read
// them. A run that leaves those cases out asks nothing of the keyboard.
const keyboard: Keyboard = settings.pageCases ? openTerminal() : { listen: () => () => undefined };

interface Started {
	readonly target: GraphTenantSetup;
	readonly callbacks: CallbackServer;
}

let started: Promise<Started> | null = null;
const start = (): Promise<Started> =>
	(started ??= (async () => {
		const callbacks = await startCallbackServer(settings.callbackPort);
		const write = (text: string): void => {
			process.stderr.write(text);
		};
		const target = makeGraphTenantSetup(
			{
				role: settings.role,
				onboardingClient: settings.onboardingClient,
				bridgeAppId: settings.bridgeAppId,
				bridgeAppName: TEST_APP_NAME,
				adminAddress: settings.adminAddress,
				memberAddress: settings.memberAddress,
				guestDomain: settings.guestDomain,
				authorityUrl: AUTHORITY_URL,
				graphUrl: GRAPH_URL,
				callbackPort: settings.callbackPort,
				logger: makeLogger(BRIDGE_SERVICE_NAME, 'warn', process.stderr.fd),
				waits: REAL_WAITS
			},
			{
				person: makeTerminalPerson({
					browserCommand: settings.browserCommand,
					write,
					keyboard,
					plannedPages: settings.pageCases ? PLANNED_PAGES : PLANNED_SESSION_PAGES
				}),
				callbacks,
				write
			}
		);
		return { target, callbacks };
	})());

describeTenantSetupContract('Graph', async () => (await start()).target.makeContext(), {
	role: settings.role,
	...(settings.pageCases
		? {}
		: {
				pageCasesLeftOutBecause:
					'The other tenant’s run holds the cases that watch a page of Microsoft’s'
			})
});

// The run ends by deleting the guest accounts that it invited, and says what stays in the tenant.
afterAll(async () => {
	if (started === null) return;
	const { target, callbacks } = await started;
	try {
		await target.finish();
	} finally {
		await callbacks.close();
	}
});

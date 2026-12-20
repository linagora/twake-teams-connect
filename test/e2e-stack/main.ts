import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import { startFakeHomeserver } from '../harness/fake-homeserver.js';
import { startFakeSso, type FakePerson } from '../harness/fake-sso.js';
import { startFakeWorkplace, type FakeOrganization } from '../harness/fake-workplace.js';
import { CHART_VERSION } from '../harness/platform-bridge.js';
import { startPlatform } from '../harness/platform.js';
import { startPostgres } from '../harness/postgres.js';
import { startControl } from './control.js';

// The stack the console's journeys run against (console/e2e): the platform, with the console it
// serves, on a Postgres in Docker and the fakes of what the platform meets, that of Twake's SSO
// first. The platform runs from its sources, with the console built in console/dist, or, with
// E2E_APP_IMAGE, as that image runs it (Linux): the production image, as the twake-react-app
// standard asks. Every address it listens on is the machine's own. It writes where everything is,
// once an authenticated request has crossed the platform and the SSO, and stops on SIGTERM.
//
// The fakes join here as the console's sections need them: each is started below and its address
// written in the state file, which the journeys read (console/e2e/helpers/stack.ts).
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STATE_FILE = resolve(ROOT, 'console/e2e/.stack/stack.json');
const CONSOLE_DIR = resolve(ROOT, process.env['E2E_CONSOLE_DIR'] ?? 'console/dist');
const IMAGE = process.env['E2E_APP_IMAGE'] === '' ? undefined : process.env['E2E_APP_IMAGE'];
const LOOPBACK = '127.0.0.1';

// The people the SSO's page offers: a platform admin, someone the SSO vouches for who has no role,
// and someone whose tokens the SSO cannot answer for.
const PLATFORM_ADMIN: FakePerson = { email: 'ada.admin@linagora.example', name: 'Ada Admin' };
const OUTSIDER: FakePerson = { email: 'olive.outsider@example.test', name: 'Olive Outsider' };
const UNREACHABLE: FakePerson = {
	email: 'uma.unreachable@example.test',
	name: 'Uma Unreachable',
	unreachable: true
};

function say(message: string): void {
	process.stdout.write(`${message}\n`);
}

const postgres = await startPostgres();
const sso = await startFakeSso({
	// A browser signs in over plain HTTP only on a localhost name.
	hostname: 'localhost',
	listenHost: LOOPBACK,
	persons: [PLATFORM_ADMIN, OUTSIDER, UNREACHABLE]
});
// The organizations the fake control plane deploys: none until a journey makes one, through the
// control server below.
const organizations = new Map<string, FakeOrganization>();
const workplace = await startFakeWorkplace(organizations, { listenHost: LOOPBACK });
// A homeserver that answers, where the platform checks an address before it creates a bridge, and an
// address where none does: the one that answered, once it is closed.
const homeserver = await startFakeHomeserver({ listenHost: LOOPBACK });
const silent = await startFakeHomeserver({ listenHost: LOOPBACK });
const unreachableHomeserverUrl = silent.url;
await silent.close();
// What the console proposes for an organization's bridge, from the environment's patterns.
const HOMESERVER_URL_PATTERN = `${homeserver.url}/{organization}`;
const TWAKE_CHAT_URL_PATTERN = 'https://chat-{organization}.example.org';
const platform = await startPlatform(postgres.adminUrl, workplace, {
	...(IMAGE === undefined ? {} : { image: IMAGE }),
	settings: {
		HTTP_HOST: LOOPBACK,
		ORGANIZATIONS_HOMESERVER_URL_PATTERN: HOMESERVER_URL_PATTERN,
		ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN: TWAKE_CHAT_URL_PATTERN
	},
	console: {
		sso,
		platformAdmins: [PLATFORM_ADMIN.email],
		...(IMAGE === undefined ? { directory: CONSOLE_DIR } : {})
	}
});

// A platform admin's access token must open the console's API: the platform asks the SSO about it,
// and tells the role the setting gives.
const { accessToken } = sso.signIn(PLATFORM_ADMIN);
const me = await fetch(`${platform.publicUrl}/console/api/me`, {
	headers: { authorization: `Bearer ${accessToken}` }
});
const told = z.object({ roles: z.array(z.string()) }).safeParse(await me.json());
if (me.status !== 200 || !told.success || !told.data.roles.includes('platform-admin')) {
	throw new Error(`The platform does not tell a platform admin so: ${String(me.status)}`);
}

const control = await startControl({
	organizations,
	platform,
	homeserverUrl: homeserver.url,
	chartVersion: CHART_VERSION,
	listenHost: LOOPBACK
});

await mkdir(dirname(STATE_FILE), { recursive: true });
await writeFile(
	STATE_FILE,
	JSON.stringify({
		consoleUrl: `${platform.publicUrl}/console/`,
		platformUrl: platform.publicUrl,
		ssoUrl: sso.issuer,
		controlUrl: control.url,
		persons: { platformAdmin: PLATFORM_ADMIN, outsider: OUTSIDER, unreachable: UNREACHABLE },
		organizations: {
			homeserverUrlPattern: HOMESERVER_URL_PATTERN,
			twakeChatUrlPattern: TWAKE_CHAT_URL_PATTERN,
			unreachableHomeserverUrl
		}
	})
);
say(`The stack is ready: ${platform.publicUrl}/console/`);

let stopping = false;
async function stop(): Promise<void> {
	if (stopping) return;
	stopping = true;
	await rm(STATE_FILE, { force: true });
	await control.close();
	const failures = await platform.stop();
	await workplace.close();
	await homeserver.close();
	await sso.close();
	await postgres.container.remove();
	for (const failure of failures) say(`The platform stopped badly: ${failure}`);
	process.exit(failures.length === 0 ? 0 : 1);
}
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());

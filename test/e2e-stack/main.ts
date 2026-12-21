import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../../src/platform/connections/microsoft.js';
import { startFakeHomeserver } from '../harness/fake-homeserver.js';
import {
	startFakeLdapRest,
	type FakeOrganization as FakeDirectoryOrganization
} from '../harness/fake-ldap-rest.js';
import { startFakeMicrosoft } from '../harness/fake-microsoft.js';
import { startFakeSso, type FakePerson } from '../harness/fake-sso.js';
import { startFakeWorkplace, type FakeOrganization } from '../harness/fake-workplace.js';
import { CHART_VERSION } from '../harness/platform-bridge.js';
import { startPlatform } from '../harness/platform.js';
import { startPostgres } from '../harness/postgres.js';
import {
	ALLOWLIST_DIRECTORY,
	ALLOWLIST_ORGANIZATION,
	seedAllowlistOrganization
} from './allowlist-organization.js';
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
const PLATFORM_ADMIN: FakePerson = {
	email: 'ada.admin@linagora.example',
	name: 'Ada Admin',
	subject: 'subject-of-ada-admin'
};
const OUTSIDER: FakePerson = { email: 'olive.outsider@example.test', name: 'Olive Outsider' };
const UNREACHABLE: FakePerson = {
	email: 'uma.unreachable@example.test',
	name: 'Uma Unreachable',
	unreachable: true
};

// The organizations of Twake Workplace's directory, and their people. Acme Industries has a bridge,
// which waits for its home tenant, and Globex has none. The owner of each is who signs in as its
// organization admin, and signs in to nobody else's.
const OWN_ORGANIZATION = { id: 'acme', name: 'Acme Industries', domain: 'acme.example.test' };
const OTHER_ORGANIZATION = { id: 'globex', name: 'Globex', domain: 'globex.example.test' };
const ORGANIZATION_ADMIN: FakePerson = {
	email: 'olga.fournier@acme.example.test',
	name: 'Olga Fournier'
};
const OTHER_ORGANIZATION_ADMIN: FakePerson = {
	email: 'gina.renaud@globex.example.test',
	name: 'Gina Renaud'
};
// An organization whose users the directory gives badly, so that its screen says its admins are
// unavailable; one that has a bridge and no entry in the directory, which a platform admin opens; and
// a person for whom the directory fails, whom the console must not tell that they have no role.
const UNREADABLE_ORGANIZATION = { id: 'shaky', name: 'Shaky Works', domain: 'shaky.example.test' };
const UNREADABLE_ORGANIZATION_ADMIN: FakePerson = {
	email: 'mara.dubois@shaky.example.test',
	name: 'Mara Dubois'
};
const UNKNOWN_ORGANIZATION = { id: 'orphan', name: 'Orphan', domain: 'orphan.example.test' };
const DIRECTORY_UNREACHABLE: FakePerson = {
	email: 'dora.directory@example.test',
	name: 'Dora Directory'
};
// An admin of both organizations, whose home lets them choose one.
const MULTI_ORGANIZATION_ADMIN: FakePerson = { email: 'sam.roux@example.test', name: 'Sam Roux' };
const MULTI_ORGANIZATION_USER = {
	uid: 'sam',
	displayName: MULTI_ORGANIZATION_ADMIN.name,
	mail: MULTI_ORGANIZATION_ADMIN.email,
	role: 'admin'
} as const;
const DIRECTORY: readonly FakeDirectoryOrganization[] = [
	{
		...OWN_ORGANIZATION,
		users: [
			MULTI_ORGANIZATION_USER,
			{
				uid: 'olga',
				displayName: ORGANIZATION_ADMIN.name,
				mail: ORGANIZATION_ADMIN.email,
				role: 'owner'
			},
			{
				uid: 'adam',
				displayName: 'Adam Lefèvre',
				mail: 'adam.lefevre@acme.example.test',
				role: 'admin'
			},
			{
				uid: 'dana',
				displayName: 'Dana Morel',
				mail: 'dana.morel@acme.example.test',
				role: 'admin',
				disabled: true
			},
			{ uid: 'mia', displayName: 'Mia Petit', mail: 'mia.petit@acme.example.test', role: 'member' }
		]
	},
	{
		...OTHER_ORGANIZATION,
		users: [
			MULTI_ORGANIZATION_USER,
			{
				uid: 'gina',
				displayName: OTHER_ORGANIZATION_ADMIN.name,
				mail: OTHER_ORGANIZATION_ADMIN.email,
				role: 'owner'
			}
		]
	},
	{
		...UNREADABLE_ORGANIZATION,
		usersUnreadable: true,
		users: [
			{
				uid: 'mara',
				displayName: UNREADABLE_ORGANIZATION_ADMIN.name,
				mail: UNREADABLE_ORGANIZATION_ADMIN.email,
				role: 'owner'
			}
		]
	}
];
// A partner tenant of Acme Industries, which its bridge holds while it waits for its home tenant.
const PARTNER_TENANT = {
	id: '3f6d1a52-9c1e-4b7a-8e47-5d2c0a9b6f10',
	name: 'Initech Partners',
	emailDomains: ['initech.example.test', 'initech-partners.example.test']
};

function say(message: string): void {
	process.stdout.write(`${message}\n`);
}

const postgres = await startPostgres();
const sso = await startFakeSso({
	// A browser signs in over plain HTTP only on a localhost name.
	hostname: 'localhost',
	listenHost: LOOPBACK,
	persons: [
		PLATFORM_ADMIN,
		ORGANIZATION_ADMIN,
		OTHER_ORGANIZATION_ADMIN,
		MULTI_ORGANIZATION_ADMIN,
		UNREADABLE_ORGANIZATION_ADMIN,
		DIRECTORY_UNREACHABLE,
		OUTSIDER,
		UNREACHABLE,
		ALLOWLIST_ORGANIZATION.admin
	]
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
const ldapRest = await startFakeLdapRest({ listenHost: LOOPBACK });
ldapRest.setDirectory([...DIRECTORY, ALLOWLIST_DIRECTORY]);
ldapRest.failForAddress(DIRECTORY_UNREACHABLE.email);
// Microsoft, as a tenant admin meets it when a connection URL sends them to its pages: the Teams
// simulator plays the admin consent, the sign-in and Graph's organization, and a journey adds the
// tenants and administrators it needs through its control surface.
const microsoft = await startFakeMicrosoft();
const platform = await startPlatform(postgres.adminUrl, workplace, {
	...(IMAGE === undefined ? {} : { image: IMAGE }),
	settings: {
		HTTP_HOST: LOOPBACK,
		ORGANIZATIONS_HOMESERVER_URL_PATTERN: HOMESERVER_URL_PATTERN,
		ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN: TWAKE_CHAT_URL_PATTERN,
		...microsoft.platformSettings
	},
	console: {
		sso,
		platformAdmins: [PLATFORM_ADMIN.email],
		ldapRest,
		...(IMAGE === undefined ? { directory: CONSOLE_DIR } : {})
	}
});
// The app registration lists the platform's two redirect URIs of a connection, as its script adds.
await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));

// A bridge is created without tenants, as the console creates them, so that it waits for its home
// tenant: Acme Industries', which takes a partner tenant, and one the directory knows nothing of.
async function createWaitingBridge(organization: { id: string; domain: string }): Promise<string> {
	const created = await platform.callApi('POST', '/bridges', {
		organizationId: organization.id,
		serverName: organization.domain,
		homeserverUrl: `http://${LOOPBACK}:9`,
		twakeChatUrl: `https://chat.${organization.domain}`
	});
	const bridge = z.object({ id: z.string() }).safeParse(created.body);
	if (created.status !== 201 || !bridge.success) {
		throw new Error(`The platform did not create a bridge: ${String(created.status)}`);
	}
	return bridge.data.id;
}
const acmeBridgeId = await createWaitingBridge(OWN_ORGANIZATION);
await createWaitingBridge(UNKNOWN_ORGANIZATION);
const tenanted = await platform.callApi('PUT', `/bridges/${acmeBridgeId}/tenants`, {
	partners: [PARTNER_TENANT]
});
if (tenanted.status !== 200) {
	throw new Error(`The platform did not take the partner tenant: ${JSON.stringify(tenanted.body)}`);
}

// An organization whose bridge runs, with an allowlist whose people are in a directory.
await seedAllowlistOrganization({
	platform,
	organizations,
	homeserverUrl: homeserver.url,
	postgresAdminUrl: postgres.adminUrl,
	chartVersion: CHART_VERSION
});

// A platform admin's access token must open the console's API: the platform asks the SSO about it,
// and tells the role the setting gives. An organization admin's, which the directory gives, must
// too: the platform signs its request to the directory as the directory's server checks it.
async function fetchRoles(person: FakePerson): Promise<readonly string[] | null> {
	const { accessToken } = sso.signIn(person);
	const answer = await fetch(`${platform.publicUrl}/console/api/me`, {
		headers: { authorization: `Bearer ${accessToken}` }
	});
	const told = z.object({ roles: z.array(z.string()) }).safeParse(await answer.json());
	return answer.status === 200 && told.success ? told.data.roles : null;
}
for (const [person, role] of [
	[PLATFORM_ADMIN, 'platform-admin'],
	[ORGANIZATION_ADMIN, 'organization-admin']
] as const) {
	if (!(await fetchRoles(person))?.includes(role)) {
		throw new Error(`The platform does not tell a person that they are a ${role}`);
	}
}

const control = await startControl({
	organizations,
	platform,
	sso,
	directory: ldapRest,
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
		// Where a journey adds the Microsoft tenants and administrators a connection needs.
		microsoftUrl: microsoft.authorityUrl,
		// The LINAGORA app's id, which a partner tenant's script takes as its `-AppId`.
		microsoftAppId: microsoft.clientId,
		persons: {
			platformAdmin: PLATFORM_ADMIN,
			organizationAdmin: ORGANIZATION_ADMIN,
			otherOrganizationAdmin: OTHER_ORGANIZATION_ADMIN,
			multiOrganizationAdmin: MULTI_ORGANIZATION_ADMIN,
			unreadableOrganizationAdmin: UNREADABLE_ORGANIZATION_ADMIN,
			directoryUnreachable: DIRECTORY_UNREACHABLE,
			outsider: OUTSIDER,
			unreachable: UNREACHABLE,
			allowlistAdmin: ALLOWLIST_ORGANIZATION.admin
		},
		organizations: {
			homeserverUrlPattern: HOMESERVER_URL_PATTERN,
			twakeChatUrlPattern: TWAKE_CHAT_URL_PATTERN,
			unreachableHomeserverUrl
		},
		// The organizations of the fake directory: the one the first organization admin administers,
		// whose bridge waits for its home tenant, the one only the other does, which has no bridge, the
		// one whose users the directory gives badly, and the one that has a bridge and no entry in the
		// directory.
		directoryOrganizations: {
			own: OWN_ORGANIZATION,
			other: OTHER_ORGANIZATION,
			unreadable: UNREADABLE_ORGANIZATION,
			unknown: UNKNOWN_ORGANIZATION
		},
		// The partner tenant that the bridge of the first organization holds.
		tenants: { partner: PARTNER_TENANT },
		// The organization whose bridge runs, and whose allowlist the journeys keep.
		allowlist: ALLOWLIST_ORGANIZATION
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
	await ldapRest.close();
	await microsoft.close();
	await workplace.close();
	await homeserver.close();
	await sso.close();
	await postgres.container.remove();
	for (const failure of failures) say(`The platform stopped badly: ${failure}`);
	process.exit(failures.length === 0 ? 0 : 1);
}
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());

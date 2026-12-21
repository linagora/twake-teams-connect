import { z } from 'zod';

import type { FakeOrganization as FakeDirectoryOrganization } from '../harness/fake-ldap-rest.js';
import type { FakePerson } from '../harness/fake-sso.js';
import type { FakeOrganization } from '../harness/fake-workplace.js';
import type { RunningPlatform } from '../harness/platform.js';
import { saveLink } from '../harness/postgres.js';

// The organization whose allowlist the console's journeys keep: Umbrella Industries, whose bridge
// runs with its home tenant and a partner tenant, against a homeserver that lets the bridge get
// ready and knows none of its people (test/harness/fake-homeserver.ts), so that nothing here is
// linked by a person: the links its allowlist tells of are written where the bridge keeps them.
const ORGANIZATION = {
	id: 'umbrella',
	name: 'Umbrella Industries',
	domain: 'umbrella.example.test'
} as const;

const ADMIN: FakePerson = { email: 'ines.mercier@umbrella.example.test', name: 'Inès Mercier' };

const HOME_TENANT = {
	id: 'b6a2f0c4-5d1e-4c8a-9f3b-2e7d6a1c0b84',
	name: 'Umbrella Group',
	emailDomains: ['umbrella.example.test']
};
const PARTNER_TENANT = {
	id: '7e1d9c35-0a4b-4f62-8d17-c3b5a9e2f640',
	name: 'Wayne Partners',
	emailDomains: ['wayne.example.test']
};

// When Microsoft stopped letting the bridge act through Hugo's guest account.
const BROKEN_AT = '2026-12-12T14:03:00.000Z';

interface Person {
	readonly uid: string;
	readonly name: string;
	readonly role?: 'owner' | 'member';
	readonly disabled?: true;
}

// A person's address and Matrix account are built on their uid, which a directory that names a person
// by their address's local part makes the same.
const PEOPLE = {
	hugo: { uid: 'hugo.lefevre', name: 'Hugo Lefèvre' },
	lea: { uid: 'lea.moreau', name: 'Léa Moreau' },
	jean: { uid: 'jean.petit', name: 'Jean Petit' },
	nina: { uid: 'nina.rossi', name: 'Nina Rossi' },
	omar: { uid: 'omar.haddad', name: 'Omar Haddad' },
	quentin: { uid: 'quentin.bernard', name: 'Quentin Bernard' },
	paul: { uid: 'paul.durand', name: 'Paul Durand', disabled: true }
} as const satisfies Record<string, Person>;

// A family whose search takes two pages.
const FAMILY = [
	'Anne',
	'Bruno',
	'Chloé',
	'David',
	'Émilie',
	'François',
	'Gabrielle',
	'Hélène',
	'Isabelle',
	'Julien',
	'Karim',
	'Laure'
].map((given) => ({
	uid: `${given
		.normalize('NFD')
		.replaceAll(/\p{Diacritic}/gu, '')
		.toLowerCase()}.martin`,
	name: `${given} Martin`
}));

function makeAddress(person: Pick<Person, 'uid'>): string {
	return `${person.uid}@${ORGANIZATION.domain}`;
}

function makeMatrixUserId(person: Pick<Person, 'uid'>): string {
	return `@${person.uid}:${ORGANIZATION.domain}`;
}

// What a journey reads of a person.
function describePerson(person: Person): {
	readonly name: string;
	readonly mail: string;
	readonly matrixUserId: string;
} {
	return {
		name: person.name,
		mail: makeAddress(person),
		matrixUserId: makeMatrixUserId(person)
	};
}

const DIRECTORY: FakeDirectoryOrganization = {
	...ORGANIZATION,
	users: [
		{ uid: 'ines.mercier', displayName: ADMIN.name, mail: ADMIN.email, role: 'owner' },
		...[...Object.values(PEOPLE), ...FAMILY].map((person) => ({
			uid: person.uid,
			displayName: person.name,
			mail: makeAddress(person),
			role: 'member' as const,
			...('disabled' in person ? { disabled: true as const } : {})
		}))
	]
};

// The address that Jean's guest account carries in the partner tenant, and the account of the person
// who left: no one of the directory has it.
const GUEST_ADDRESS = 'jean.petit@wayne.example.test';
const LEFT = {
	matrixUserId: `@claire.moreau:${ORGANIZATION.domain}`,
	mail: `claire.moreau@${ORGANIZATION.domain}`
};

// Its allowlist, in the bridge's format: Jean names the partner tenant alone, under his guest
// address, and Claire's person is no longer in the directory.
const ENTRIES = [
	{
		matrixUserId: makeMatrixUserId(PEOPLE.hugo),
		email: makeAddress(PEOPLE.hugo),
		tenants: [HOME_TENANT.name, PARTNER_TENANT.name]
	},
	{
		matrixUserId: makeMatrixUserId(PEOPLE.lea),
		email: makeAddress(PEOPLE.lea),
		tenants: [HOME_TENANT.name, PARTNER_TENANT.name]
	},
	{
		matrixUserId: makeMatrixUserId(PEOPLE.jean),
		email: GUEST_ADDRESS,
		tenants: [PARTNER_TENANT.name]
	},
	{ matrixUserId: LEFT.matrixUserId, email: LEFT.mail, tenants: [HOME_TENANT.name] }
];

// What the journeys read of this organization, which the stack's state file carries.
export const ALLOWLIST_ORGANIZATION = {
	organization: ORGANIZATION,
	admin: ADMIN,
	homeTenant: HOME_TENANT,
	partnerTenant: PARTNER_TENANT,
	brokenAt: BROKEN_AT,
	people: {
		// Their link in the home tenant is made, and the one in the partner tenant broke.
		linked: describePerson(PEOPLE.hugo),
		unlinked: describePerson(PEOPLE.lea),
		// On the allowlist with the address of a guest account, in the partner tenant alone.
		guest: { ...describePerson(PEOPLE.jean), guestMail: GUEST_ADDRESS },
		// Still on the allowlist, and in the directory no more.
		left: LEFT,
		// Whom a journey adds, a different one in each language, so that the two never meet.
		toAdd: { fr: describePerson(PEOPLE.nina), en: describePerson(PEOPLE.omar) },
		// Whom a journey picks in the directory and does not add, which no journey that adds ever has on
		// the allowlist: the journeys run at once, and one that looks for them finds them as they were.
		toPick: describePerson(PEOPLE.quentin),
		disabled: describePerson(PEOPLE.paul),
		// Twelve people whom one search matches, which the directory lists ten at a time.
		family: {
			search: 'martin',
			size: FAMILY.length,
			first: describePerson(FAMILY[0] ?? PEOPLE.hugo)
		}
	}
};

export const ALLOWLIST_DIRECTORY: FakeDirectoryOrganization = DIRECTORY;

export interface AllowlistOrganizationDeps {
	readonly platform: RunningPlatform;
	// The organizations the fake control plane deploys: this one joins them.
	readonly organizations: Map<string, FakeOrganization>;
	readonly homeserverUrl: string;
	readonly postgresAdminUrl: string;
	readonly chartVersion: string;
}

// Deploys the organization at the fake control plane, creates its bridge with its tenants, which
// runs once the platform has registered it, sets its allowlist, and writes the links that its people
// have made or had broken: the bridge's database is where a link is kept, and no person signs in at
// Microsoft in this stack to make one.
export async function seedAllowlistOrganization(deps: AllowlistOrganizationDeps): Promise<void> {
	const { platform } = deps;
	deps.organizations.set(ORGANIZATION.id, {
		chartVersion: deps.chartVersion,
		domain: ORGANIZATION.domain
	});
	const created = await platform.callApi('POST', '/bridges', {
		organizationId: ORGANIZATION.id,
		serverName: ORGANIZATION.domain,
		homeserverUrl: `${deps.homeserverUrl}/${ORGANIZATION.id}`,
		twakeChatUrl: `https://chat-${ORGANIZATION.id}.example.org`,
		tenants: { home: HOME_TENANT, partners: [PARTNER_TENANT] }
	});
	const bridge = z.object({ id: z.string() }).safeParse(created.body);
	if (created.status !== 201 || !bridge.success) {
		throw new Error(`The platform did not create a running bridge: ${JSON.stringify(created)}`);
	}
	const listed = await platform.callApi('PUT', `/bridges/${bridge.data.id}/allowlist`, ENTRIES);
	if (listed.status !== 200) {
		throw new Error(`The platform did not take the allowlist: ${JSON.stringify(listed)}`);
	}
	const database = `teamsconnect_${bridge.data.id}`;
	const hugo = makeMatrixUserId(PEOPLE.hugo);
	await saveLink(deps.postgresAdminUrl, database, {
		matrixUserId: hugo,
		tenantId: HOME_TENANT.id,
		kind: 'licensed',
		teamsUserId: 'hugo-home-account',
		brokenAt: null
	});
	await saveLink(deps.postgresAdminUrl, database, {
		matrixUserId: hugo,
		tenantId: PARTNER_TENANT.id,
		kind: 'guest',
		teamsUserId: 'hugo-guest-account',
		brokenAt: new Date(BROKEN_AT)
	});
}

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { fastify } from 'fastify';

import { makeToken } from './bridge-process.js';

// A fake of ldap-rest, Twake Workplace's directory API, with the two routes the platform reads and
// the HMAC authentication of its server (linagora/ldap-rest, `src/plugins/auth/hmac.ts`, read
// 2026-12-20): `Authorization: HMAC-SHA256 <service id>:<timestamp>:<signature>`, where the
// signature is the HMAC-SHA256 of `METHOD|PATH|timestamp|body hash`, the path as the server
// receives it, query string included, the body hash empty for a GET, and a timestamp within two
// minutes of the server's clock.
//
// It answers as Twake's plugin does (`twake-ldap-rest/`, linagora/twake-workplace-private, read
// 2026-12-20): the organizations of an address where its person is owner or admin, as full
// organization objects, and an organization's users, a page at a time, as raw mapped LDAP entries
// with every attribute they carry, key material included, which the platform must not let through.
// It matches an address as it is given, character for character, against the addresses it holds,
// which a test writes in lowercase: LDAP's rule for `mail` ignores the case (RFC 4524's
// `caseIgnoreIA5Match`, which Twake's schema was not read for: a point of the run on the
// development platform), so that a directory this fake is stricter than still finds an address
// that the platform writes in lowercase, and a test shows that the platform does.
//
// A test can give it the size limit of an OpenLDAP account that is not the root's, which stops the
// listings of an organization that more than that many people match (`setEntryLimit`).
//
// It holds no write route, so that a request of another method or to another path is one the
// platform must not make: the fake records it with the others, which a test reads.
export interface FakeLdapRest {
	// Where the platform reaches it, without a path.
	readonly url: string;
	readonly serviceId: string;
	readonly secret: string;
	// The key material and other secrets its entries carry: none may reach a log or an answer.
	readonly secrets: readonly string[];
	// Every request it received, in order, with whether its signature was right.
	readonly requests: readonly LdapRestRequest[];
	// Replaces the directory.
	setDirectory(organizations: readonly FakeOrganization[]): void;
	// Adds an organization to the directory, as Twake Workplace makes one.
	addOrganization(organization: FakeOrganization): void;
	// Changes the role of a person of an organization.
	setRole(organizationId: string, uid: string, role: FakeRole): void;
	// While it is not available, every route answers 503.
	setAvailable(available: boolean): void;
	// The organizations of this address answer 503 whenever they are asked for, whatever else the
	// directory does: a directory that fails for one person.
	failForAddress(address: string): void;
	// Every route answers 401, as when the platform's credential was removed or its secret changed,
	// until the credential is restored.
	revokeCredential(): void;
	restoreCredential(): void;
	// The most users a page holds, whatever limit a request asks for.
	setMaxPageLimit(limit: number): void;
	// Stops a listing of an organization's users as ldap-rest's is when the OpenLDAP account it binds
	// as has a size limit (#371): ldap-rest searches the organization's branch whole before it
	// pages what it finds, so that a search which more people match than the limit answers 500
	// `INTERNAL_ERROR` for each of its pages, the first included, and gives none of the people. What
	// counts is how many people match, wherever each stands in the organization: a search that
	// fewer match answers. The organizations of an address are one search that a few entries
	// match, which no limit stops. Null takes the limit away, as on the development platform, where
	// ldap-rest binds as OpenLDAP's root account, which no size limit applies to.
	setEntryLimit(limit: number | null): void;
	// The next request of the users of an organization answers an entry the platform cannot read:
	// a `uid` that is an object, with a secret in another field.
	answerNextUsersMalformed(): void;
	close(): Promise<void>;
}

export type FakeRole = 'owner' | 'admin' | 'moderator' | 'member';

export interface FakeUser {
	readonly uid: string;
	// The directory's `displayName`, absent for a person who has none.
	readonly displayName?: string;
	readonly mail: string;
	readonly role: FakeRole;
	readonly disabled?: boolean;
	readonly technical?: boolean;
	// Hands the role back as the multi-valued attribute it is in LDAP: a list of one.
	readonly roleAsList?: boolean;
	// An entry of the legacy kind, whose RDN is its `cn`, which carries no `uid`: the `uid` here
	// is its `cn`.
	readonly legacy?: boolean;
}

export interface FakeOrganization {
	readonly id: string;
	readonly name: string;
	readonly domain: string;
	readonly deleted?: boolean;
	// Every answer with the organization's users is one the platform cannot read.
	readonly usersUnreadable?: boolean;
	readonly users: readonly FakeUser[];
}

export interface LdapRestRequest {
	readonly method: string;
	readonly path: string;
	readonly query: Readonly<Record<string, string>>;
	// Whether the platform's service id and a signature that its secret makes came with it.
	readonly authenticated: boolean;
}

const TIME_WINDOW_MS = 120_000;
const DEFAULT_MAX_PAGE_LIMIT = 500;
const MIN_SEARCH_LENGTH = 2;

export interface FakeLdapRestOptions {
	readonly listenHost?: string;
}

export async function startFakeLdapRest(options: FakeLdapRestOptions = {}): Promise<FakeLdapRest> {
	const serviceId = 'twake-teams-connect-platform';
	const secret = makeToken();
	const secrets = new Set<string>();
	const requests: LdapRestRequest[] = [];
	let organizations: readonly FakeOrganization[] = [];
	let available = true;
	let credentialRevoked = false;
	let maxPageLimit = DEFAULT_MAX_PAGE_LIMIT;
	let entryLimit: number | null = null;
	let malformedNext = false;
	const failingAddresses = new Set<string>();

	const hasValidSignature = (
		method: string,
		path: string,
		authorization: string | undefined,
		hasBody: boolean
	): boolean => {
		if (credentialRevoked || hasBody) return false;
		const given = /^HMAC-SHA256 ([^:]+):(\d+):([0-9a-f]+)$/.exec(authorization ?? '');
		if (given === null) return false;
		const [, id = '', timestamp = '', signature = ''] = given;
		if (id !== serviceId || Math.abs(Date.now() - Number(timestamp)) > TIME_WINDOW_MS) return false;
		// A GET is signed without a body: its hash is empty.
		const expected = createHmac('sha256', secret)
			.update(`${method}|${path}|${timestamp}|`, 'utf8')
			.digest('hex');
		return (
			signature.length === expected.length &&
			timingSafeEqual(Buffer.from(signature, 'utf8'), Buffer.from(expected, 'utf8'))
		);
	};

	// What the directory holds of a person, as ldap-rest hands it back: every attribute of the entry.
	const toEntry = (organization: FakeOrganization, user: FakeUser): Record<string, unknown> => {
		const material = {
			publicKey: `public-key-${makeToken()}`,
			privateKey: `private-key-${makeToken()}`,
			protectedKey: `protected-key-${makeToken()}`,
			scryptSalt: `scrypt-salt-${makeToken()}`,
			mobile: `+33-${makeToken().slice(0, 12)}`,
			recoveryEmail: `recovery-${makeToken().slice(0, 12)}@recovery.example.test`
		};
		for (const value of Object.values(material)) secrets.add(value);
		const [givenName = user.uid, surname = ''] = (user.displayName ?? user.uid).split(' ');
		return {
			_id: randomUUID(),
			...(user.legacy === true ? {} : { uid: user.uid }),
			cn: user.uid,
			givenName,
			sn: surname,
			...(user.displayName === undefined ? {} : { displayName: user.displayName }),
			mail: user.mail,
			organizationId: organization.id,
			organizationRole: user.roleAsList === true ? [user.role] : user.role,
			domain: organization.domain,
			workspaceUrl: `https://${user.uid}.${organization.domain}`,
			status: user.disabled === true ? 'disabled' : 'active',
			isTechnical: user.technical === true,
			isDeleted: false,
			invited: false,
			twoFactorEnabled: 'FALSE',
			scryptR: 8,
			scryptN: 16384,
			scryptP: 1,
			scryptDKLength: 64,
			iterations: 100000,
			createTimestamp: '20260508075429Z',
			modifyTimestamp: '20260518202156Z',
			name: { givenName, familyName: surname },
			email: [{ address: user.mail, primary: true }],
			...material
		};
	};

	const toOrganizationObject = (organization: FakeOrganization): Record<string, unknown> => {
		const metadataSecret = `organization-secret-${makeToken()}`;
		secrets.add(metadataSecret);
		return {
			id: organization.id,
			name: organization.name,
			domain: organization.domain,
			baseDN: `ou=${organization.id},ou=b2b,dc=twake,dc=app`,
			status: organization.deleted === true ? 'deleted' : 'active',
			createdAt: '2025-01-23T10:30:00Z',
			metadata: { contact: metadataSecret, allowedPlans: ['pro'] }
		};
	};

	const app = fastify({ logger: false });
	app.addHook('onRequest', async (request, reply) => {
		const [path = '', query = ''] = request.raw.url?.split('?') ?? [];
		requests.push({
			method: request.method,
			path,
			query: Object.fromEntries(new URLSearchParams(query)),
			authenticated: hasValidSignature(
				request.method,
				request.raw.url ?? '',
				request.headers.authorization,
				request.headers['content-length'] !== undefined ||
					request.headers['transfer-encoding'] !== undefined
			)
		});
		if (!available) return reply.code(503).send({ error: 'unavailable' });
		if (requests.at(-1)?.authenticated !== true) {
			return reply.code(401).send({ error: 'unauthorized' });
		}
		return undefined;
	});

	// The organizations of an address where it is owner or admin.
	app.get<{ Params: { userId: string } }>(
		'/api/v1/users/:userId/organizations',
		async (request, reply) => {
			const address = decodeURIComponent(request.params.userId);
			if (failingAddresses.has(address)) return reply.code(503).send({ error: 'unavailable' });
			return organizations
				.filter(
					(organization) =>
						organization.deleted !== true &&
						organization.users.some(
							(user) => user.mail === address && (user.role === 'owner' || user.role === 'admin')
						)
				)
				.map(toOrganizationObject);
		}
	);

	app.get<{
		Params: { id: string };
		Querystring: Record<string, string | undefined>;
	}>('/api/v1/organizations/:id/users', async (request, reply) => {
		const organization = organizations.find(({ id }) => id === request.params.id);
		if (organization === undefined) {
			return reply.code(404).send({ error: 'organization not found', code: 'NOT_FOUND' });
		}
		const { search, status, isTechnical, sortBy } = request.query;
		if (search !== undefined && search.length < MIN_SEARCH_LENGTH) {
			return reply.code(400).send({
				error: 'Search query must be at least 2 characters',
				code: 'INVALID_SEARCH_QUERY'
			});
		}
		if (malformedNext || organization.usersUnreadable === true) {
			malformedNext = false;
			const secretInMalformed = `malformed-secret-${makeToken()}`;
			secrets.add(secretInMalformed);
			return {
				users: [{ uid: { unexpected: secretInMalformed }, privateKey: secretInMalformed }],
				pagination: { page: 1, limit: 1, total: 1, totalPages: 1, hasNextPage: false }
			};
		}
		const page = Number.parseInt(request.query.page ?? '', 10) || 1;
		const limit = Math.min(Number.parseInt(request.query.limit ?? '', 10) || 20, maxPageLimit);
		const needle = search?.toLowerCase();
		const matching = organization.users
			.filter((user) => (isTechnical === 'true') === (user.technical === true))
			.filter(
				(user) => status === undefined || (user.disabled === true) === (status === 'disabled')
			)
			.filter(
				(user) =>
					needle === undefined ||
					[user.uid, user.mail, user.displayName ?? ''].some((value) =>
						value.toLowerCase().includes(needle)
					)
			)
			.toSorted((a, b) => (sortBy === 'uid' ? a.uid.localeCompare(b.uid) : 0));
		// ldap-rest 2.15.2 searches the whole branch with no paging control and no client size limit
		// (`UserManager.listUsers` of twake-ldap-rest 0.9.8), so that OpenLDAP stops after its limit and
		// ldapts throws `SizeLimitExceededError` where it would hand the entries back, and the plugin
		// answers this, `sendInternalError` (read 2026-12-24, and run against OpenLDAP 2.6.7).
		if (entryLimit !== null && matching.length > entryLimit) {
			return reply.code(500).send({ error: 'Error listing users', code: 'INTERNAL_ERROR' });
		}
		const totalPages = Math.ceil(matching.length / limit);
		return {
			users: matching
				.slice((page - 1) * limit, page * limit)
				.map((user) => toEntry(organization, user)),
			pagination: {
				page,
				limit,
				total: matching.length,
				totalPages,
				hasNextPage: page < totalPages,
				hasPreviousPage: page > 1
			}
		};
	});

	app.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ error: 'not found' }));

	await app.listen({ host: options.listenHost ?? '127.0.0.1', port: 0 });
	const address = app.server.address();
	if (address === null || typeof address === 'string') throw new Error('The fake has no port');

	return {
		url: `http://127.0.0.1:${address.port}`,
		serviceId,
		secret,
		get secrets() {
			return [...secrets];
		},
		requests,
		setDirectory: (value) => {
			organizations = value;
		},
		addOrganization: (organization) => {
			organizations = [...organizations, organization];
		},
		setRole: (organizationId, uid, role) => {
			organizations = organizations.map((organization) =>
				organization.id === organizationId
					? {
							...organization,
							users: organization.users.map((user) => (user.uid === uid ? { ...user, role } : user))
						}
					: organization
			);
		},
		setAvailable: (value) => {
			available = value;
		},
		failForAddress: (address) => {
			failingAddresses.add(address);
		},
		revokeCredential: () => {
			credentialRevoked = true;
		},
		restoreCredential: () => {
			credentialRevoked = false;
		},
		setMaxPageLimit: (limit) => {
			maxPageLimit = limit;
		},
		setEntryLimit: (limit) => {
			entryLimit = limit;
		},
		answerNextUsersMalformed: () => {
			malformedNext = true;
		},
		close: async () => {
			await app.close();
		}
	};
}

import { createHmac } from 'node:crypto';
import { z } from 'zod';

import type { LdapRestConfig } from '../config.js';

// The platform's two reads of ldap-rest, Twake Workplace's directory API (linagora/ldap-rest and the
// plugin of Twake's, `twake-ldap-rest/` of linagora/twake-workplace-private, read 2026-12-20):
// the organizations an address is owner or admin of, and an organization's users, a page at a time.
//
// ldap-rest gives a service with an HMAC credential every right, so that the platform must be unable
// to write: this client has no other method than these two, builds nothing but a GET, and keeps
// nothing but the few fields each read is for. Twake Pro's back end uses `@linagora/ldap-rest-client`
// (MIT, 1.8.0) for the same reads; it is not used here since it brings every write of ldap-rest
// with it, hands each entry back whole, key material included, follows redirects and logs each
// request's path, which holds an address (docs/decisions.md, 2026-12-20).

// What the directory tells of an organization, and nothing of its metadata or its LDAP branch.
export interface DirectoryOrganization {
	readonly id: string;
	// The organization's name, or its id for an organization that has none.
	readonly name: string;
	readonly domain: string | null;
}

export type DirectoryRole = 'owner' | 'admin' | 'moderator' | 'member';
export type DirectoryStatus = 'active' | 'disabled';

// What the directory tells of a person of an organization: who they are, how to write to them, what
// they may do in the organization, and whether their account works. Nothing else of the entry
// crosses this boundary.
export interface DirectoryUser {
	readonly uid: string;
	// The directory's display name, or the uid for a person who has none.
	readonly displayName: string;
	readonly mail: string | null;
	readonly role: DirectoryRole;
	readonly status: DirectoryStatus;
}

// An owner or an admin of an organization.
export type DirectoryAdminRole = 'owner' | 'admin';

export interface DirectoryAdmin extends DirectoryUser {
	readonly role: DirectoryAdminRole;
}

export function isDirectoryAdmin(user: DirectoryUser): user is DirectoryAdmin {
	return user.role === 'owner' || user.role === 'admin';
}

export interface UsersQuery {
	// From 1.
	readonly page: number;
	// ldap-rest gives a page of this size at most, 500 on the development platform.
	readonly limit: number;
	// At least `MIN_SEARCH_LENGTH` characters, which ldap-rest matches in a person's uid, name and
	// address, anywhere in them.
	readonly search?: string;
}

export interface DirectoryUsersPage {
	readonly users: readonly DirectoryUser[];
	// What ldap-rest says of the page it gave, which may be smaller than the one asked for.
	readonly page: number;
	readonly limit: number;
	readonly total: number;
	readonly hasNextPage: boolean;
}

export const MIN_SEARCH_LENGTH = 2;

// Why a read did not give an answer: the directory is out of reach, or out of order, or it refuses
// the platform's credential, or what it answered is not what ldap-rest answers. The error holds
// none of the request or the answer, since both carry addresses and key material: its kind, which
// is its `code` for `summarizeError`, with the system's own code when there is one
// (`unreachable:ECONNREFUSED`), and the status of the answer.
export type LdapRestFailure = 'unreachable' | 'refused' | 'failed' | 'unreadable';

export class LdapRestError extends Error {
	readonly kind: LdapRestFailure;
	readonly statusCode: number | null;
	readonly code: string;

	constructor(
		kind: LdapRestFailure,
		statusCode: number | null = null,
		systemCode: string | null = null
	) {
		super(`ldap-rest ${kind}`);
		this.name = 'LdapRestError';
		this.kind = kind;
		this.statusCode = statusCode;
		this.code = systemCode === null ? kind : `${kind}:${systemCode}`;
	}
}

// The directory's two reads. An address's organizations come empty for a person who administers
// none; an organization the directory does not know is null.
export interface LdapRest {
	fetchOrganizationsOf(address: string): Promise<readonly DirectoryOrganization[]>;
	fetchUsers(organizationId: string, query: UsersQuery): Promise<DirectoryUsersPage | null>;
}

// Longer than ldap-rest takes to list a big organization: it searches the whole branch for each page.
const REQUEST_TIMEOUT_MS = 10_000;
const NOT_FOUND = 404;
const REFUSED_STATUSES: readonly number[] = [401, 403];

// A text that ldap-rest gives as a string or as the list of one that LDAP's multi-valued attributes
// make, trimmed, with no empty text.
const trimmedText = z
	.union([z.string(), z.array(z.string()).min(1)])
	.transform((value) => (typeof value === 'string' ? value : (value[0] ?? '')).trim())
	.pipe(z.string().min(1));

// A field that may be absent, or be anything but a text: it then reads as absent.
const optionalTrimmedText = trimmedText.optional().catch(undefined);

const organizationSchema = z.object({
	id: trimmedText,
	name: optionalTrimmedText,
	domain: optionalTrimmedText
});

// A user as the platform keeps them, whatever else their entry holds, which the schema strips.
const userSchema = z
	.object({
		uid: optionalTrimmedText,
		cn: optionalTrimmedText,
		displayName: optionalTrimmedText,
		mail: optionalTrimmedText,
		organizationRole: optionalTrimmedText,
		status: optionalTrimmedText
	})
	.transform((raw, context): DirectoryUser => {
		// An entry of the legacy kind has a cn and no uid, and both are unique in the directory
		// (`UserManager.resolveId` of twake-ldap-rest, read 2026-12-20).
		const uid = raw.uid ?? raw.cn;
		if (uid === undefined) {
			context.addIssue({ code: 'custom', message: 'No uid' });
			return z.NEVER;
		}
		return {
			uid,
			displayName: raw.displayName ?? uid,
			mail: raw.mail ?? null,
			role: toRole(raw.organizationRole),
			// Without the lock configured ldap-rest says nothing, which reads as a working account.
			status: raw.status?.toLowerCase() === 'disabled' ? 'disabled' : 'active'
		};
	});

const usersPageSchema = z.object({
	users: z.array(userSchema),
	pagination: z.object({
		page: z.number().int().min(1),
		limit: z.number().int().min(1),
		total: z.number().int().min(0),
		hasNextPage: z.boolean()
	})
});

const ROLES: readonly DirectoryRole[] = ['owner', 'admin', 'moderator', 'member'];

// Every character but an unreserved one of RFC 3986 is percent-encoded, so that the path and the
// query the request signs are the ones the server receives, which URL parsing cannot change.
function encodeComponent(value: string): string {
	return encodeURIComponent(value).replace(
		/[!'()*]/g,
		(character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
	);
}

function toRole(value: string | undefined): DirectoryRole {
	const role = value?.toLowerCase();
	// A person with no role or a role the API never assigns is a member, as ldap-rest reads it.
	return ROLES.find((known) => known === role) ?? 'member';
}

export function makeLdapRest(config: LdapRestConfig): LdapRest {
	// `HMAC-SHA256 <service id>:<timestamp>:<signature>`, the signature being the HMAC-SHA256 of
	// `METHOD|PATH|timestamp|body hash` under the secret, the path with its query string, and the
	// body hash empty for a GET (ldap-rest's `src/plugins/auth/hmac.ts`, read 2026-12-20).
	const makeAuthorization = (path: string): string => {
		const timestamp = Date.now();
		const signature = createHmac('sha256', config.secret)
			.update(`GET|${path}|${String(timestamp)}|`, 'utf8')
			.digest('hex');
		return `HMAC-SHA256 ${config.serviceId}:${String(timestamp)}:${signature}`;
	};

	// The answer's JSON, or null for a 404.
	const fetchJson = async (path: string): Promise<unknown> => {
		let answer: Response;
		try {
			answer = await fetch(`${config.url}${path}`, {
				method: 'GET',
				headers: { authorization: makeAuthorization(path), accept: 'application/json' },
				// A redirect would take the credential's signature somewhere it does not sign for.
				redirect: 'error',
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
			});
		} catch (error: unknown) {
			throw new LdapRestError('unreachable', null, findCode(error));
		}
		if (answer.status === NOT_FOUND) {
			await answer.body?.cancel();
			return null;
		}
		if (!answer.ok) {
			await answer.body?.cancel();
			throw new LdapRestError(
				REFUSED_STATUSES.includes(answer.status) ? 'refused' : 'failed',
				answer.status
			);
		}
		try {
			return await answer.json();
		} catch {
			throw new LdapRestError('unreadable', answer.status);
		}
	};

	return {
		fetchOrganizationsOf: async (address) => {
			const body = await fetchJson(`/api/v1/users/${encodeComponent(address)}/organizations`);
			// ldap-rest answers an empty list for an address with no organization, so that a 404 is not its
			// answer to this read: it is a failure, where an empty list is a person without a role.
			if (body === null) throw new LdapRestError('failed', NOT_FOUND);
			const parsed = z.array(organizationSchema).safeParse(body);
			if (!parsed.success) throw new LdapRestError('unreadable');
			return parsed.data.map((raw) => ({
				id: raw.id,
				name: raw.name ?? raw.id,
				domain: raw.domain ?? null
			}));
		},
		fetchUsers: async (organizationId, query) => {
			// The order of the pages holds from one request to the next only when it is asked for.
			const parameters = [
				`page=${String(query.page)}`,
				`limit=${String(query.limit)}`,
				'sortBy=uid',
				...(query.search === undefined ? [] : [`search=${encodeComponent(query.search)}`])
			];
			const body = await fetchJson(
				`/api/v1/organizations/${encodeComponent(organizationId)}/users?${parameters.join('&')}`
			);
			if (body === null) return null;
			const parsed = usersPageSchema.safeParse(body);
			if (!parsed.success) throw new LdapRestError('unreadable');
			return { users: parsed.data.users, ...parsed.data.pagination };
		}
	};
}

// The system's code of a failed request, or the name of a timeout's error: what a log may say of it.
function findCode(error: unknown): string | null {
	const cause =
		typeof error === 'object' && error !== null && 'cause' in error ? error.cause : null;
	for (const candidate of [cause, error]) {
		if (typeof candidate === 'object' && candidate !== null) {
			if ('code' in candidate && typeof candidate.code === 'string') return candidate.code;
			if ('name' in candidate && candidate.name === 'TimeoutError') return 'TimeoutError';
		}
	}
	return null;
}

import { asRecord } from '@/adapters/http/json';
import {
	findRefusalCode,
	type AccountStatus,
	type Allowlist,
	type AllowlistChange,
	type AllowlistEntry,
	type DirectoryPage,
	type DirectoryPerson,
	type DirectoryState,
	type EntryPerson,
	type LinkState,
	type RefusalCode,
	type TenantLink
} from '@/domain/allowlist';
import type { OrganizationTenants, Tenant } from '@/domain/organization';

// What the platform's allowlist routes answer (src/platform/console/organization-allowlist-routes.ts
// and organization-directory-routes.ts), read for what the console shows of it: a body that is not
// one of them is no answer the console can act on, and gives null.

// Every item of a list, or null when the value is no list or one of its items is unreadable.
function readList<T extends object | string>(
	value: unknown,
	read: (item: unknown) => T | null
): T[] | null {
	if (!Array.isArray(value)) return null;
	const items = value.map((item: unknown) => read(item));
	return items.every((item): item is T => item !== null) ? items : null;
}

function readStatus(value: unknown): AccountStatus | null {
	return value === 'active' || value === 'disabled' ? value : null;
}

function readTenant(value: unknown): Tenant | null {
	const body = asRecord(value);
	if (body === null) return null;
	const { id, name } = body;
	const emailDomains = readList(body['emailDomains'], (domain) =>
		typeof domain === 'string' ? domain : null
	);
	if (typeof id !== 'string' || typeof name !== 'string' || emailDomains === null) return null;
	return { id, name, emailDomains };
}

function readTenants(value: unknown): OrganizationTenants | null {
	const body = asRecord(value);
	if (body === null) return null;
	const home = body['home'] === null ? null : readTenant(body['home']);
	const partners = readList(body['partners'], readTenant);
	if ((body['home'] !== null && home === null) || partners === null) return null;
	return { home, partners };
}

function readLink(value: unknown): LinkState | null {
	const body = asRecord(value);
	if (body === null) return null;
	if (body['state'] === 'made') return { state: 'made' };
	if (body['state'] === 'not made') return { state: 'not made' };
	return body['state'] === 'broken' && typeof body['brokenAt'] === 'string'
		? { state: 'broken', brokenAt: body['brokenAt'] }
		: null;
}

function readTenantLink(value: unknown): TenantLink | null {
	const body = asRecord(value);
	if (body === null) return null;
	const link = readLink(body['link']);
	return typeof body['id'] === 'string' && typeof body['name'] === 'string' && link !== null
		? { id: body['id'], name: body['name'], link }
		: null;
}

function readPerson(value: unknown): EntryPerson | null {
	const body = asRecord(value);
	if (body === null) return null;
	if (body['state'] === 'not listed') return { state: 'not listed' };
	if (body['state'] === 'unknown') return { state: 'unknown' };
	const status = readStatus(body['status']);
	const { displayName, mail } = body;
	if (
		body['state'] !== 'listed' ||
		typeof displayName !== 'string' ||
		(mail !== null && typeof mail !== 'string') ||
		status === null
	) {
		return null;
	}
	return { state: 'listed', displayName, mail, status };
}

function readEntry(value: unknown): AllowlistEntry | null {
	const body = asRecord(value);
	if (body === null) return null;
	const person = readPerson(body['person']);
	const tenants = readList(body['tenants'], readTenantLink);
	if (
		typeof body['matrixUserId'] !== 'string' ||
		typeof body['email'] !== 'string' ||
		person === null ||
		tenants === null
	) {
		return null;
	}
	return { matrixUserId: body['matrixUserId'], email: body['email'], person, tenants };
}

const DIRECTORY_STATES: readonly DirectoryState[] = [
	'available',
	'unavailable',
	'unknown',
	'unconfigured'
];

// What GET /console/api/organizations/{id}/allowlist answers.
export function readAllowlist(body: unknown): Allowlist | null {
	const answer = asRecord(body);
	if (answer === null) return null;
	const bridge = answer['bridge'] === null ? null : asRecord(answer['bridge']);
	const tenants = readTenants(answer['tenants']);
	const entries = readList(answer['entries'], readEntry);
	const directory = DIRECTORY_STATES.find((state) => state === answer['directory']);
	if (
		(answer['bridge'] !== null && typeof bridge?.['state'] !== 'string') ||
		tenants === null ||
		entries === null ||
		directory === undefined
	) {
		return null;
	}
	return {
		bridge: bridge === null ? null : { state: String(bridge['state']) },
		tenants,
		directory,
		entries
	};
}

function readDirectoryPerson(value: unknown): DirectoryPerson | null {
	const body = asRecord(value);
	if (body === null) return null;
	const status = readStatus(body['status']);
	const { matrixUserId, displayName, mail, onAllowlist } = body;
	if (
		typeof matrixUserId !== 'string' ||
		typeof displayName !== 'string' ||
		(mail !== null && typeof mail !== 'string') ||
		status === null ||
		typeof onAllowlist !== 'boolean'
	) {
		return null;
	}
	return { matrixUserId, displayName, mail, status, onAllowlist };
}

// What GET /console/api/organizations/{id}/directory answers.
export function readDirectoryPage(body: unknown): DirectoryPage | null {
	const answer = asRecord(body);
	if (answer === null) return null;
	const people = readList(answer['people'], readDirectoryPerson);
	const { page, hasNextPage } = answer;
	if (people === null || typeof page !== 'number' || typeof hasNextPage !== 'boolean') return null;
	return { people, page, hasNextPage };
}

function readCodes(value: unknown): readonly RefusalCode[] | null {
	return readList(value, (issue) => {
		const code = asRecord(issue)?.['code'];
		return typeof code === 'string' ? (findRefusalCode(code) ?? 'other') : null;
	});
}

// How the platform ended a change of an entry, by the status and the body it answered with, or
// null when it answered otherwise: a refusal of the person's token, an unexpected failure.
export function readAllowlistChange(status: number, body: unknown): AllowlistChange | null {
	const answer = asRecord(body);
	if (answer === null) return null;
	if (status === 200) {
		if (answer['changed'] === false) return { kind: 'unchanged' };
		return answer['changed'] === true && typeof answer['appliedAt'] === 'string'
			? { kind: 'applied', appliedAt: answer['appliedAt'] }
			: null;
	}
	if (status === 400 && answer['error'] === 'invalid') {
		const codes = readCodes(answer['issues']);
		return codes === null ? null : { kind: 'refused', codes };
	}
	if (status === 404 && answer['error'] === 'not found') return { kind: 'not found' };
	if (status === 422 && answer['error'] === 'not listed') return { kind: 'not listed' };
	if (status === 409 && answer['error'] === 'not running') {
		return typeof answer['state'] === 'string'
			? { kind: 'not running', state: answer['state'] }
			: null;
	}
	if (status === 503 && answer['error'] === 'unavailable') return { kind: 'directory unavailable' };
	if (status === 502 && answer['error'] === 'failed') {
		return typeof answer['step'] === 'string' && typeof answer['saved'] === 'boolean'
			? { kind: 'failed', step: answer['step'], isSaved: answer['saved'] }
			: null;
	}
	return null;
}

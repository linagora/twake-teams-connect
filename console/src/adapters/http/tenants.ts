import { asRecord } from '@/adapters/http/json';
import type {
	ConnectionAsk,
	ConnectionRevocation,
	TenantChange,
	TenantIssue
} from '@/application/ports/console-api';
import {
	findOptionalConsent,
	type OptionalConsent,
	type OrganizationTenants,
	type Tenant
} from '@/domain/organization';
import {
	findTenantValueName,
	findTenantValueProblem,
	type ConnectionRole,
	type GivenConnection,
	type PendingConnection,
	type StayingInTenant,
	type TenantChangeProgress,
	type TenantsOverview
} from '@/domain/tenants';

// What the platform's `GET /console/api/organizations/{id}/tenants` and the calls that change them
// answer (src/platform/console/organization-tenants-routes.ts), read for what the console shows of
// it: a body that is not one of them is no answer the console can act on, and gives null.

function readRole(value: unknown): ConnectionRole | null {
	return value === 'home' || value === 'partner' ? value : null;
}

// The optional permissions a tenant's answer names, or null where it names none because no session set the
// tenant up. A word of a later platform, which this build cannot word, is left out as a role is in
// /console/api/me.
function readOptionalConsents(value: unknown): readonly OptionalConsent[] | null {
	if (!Array.isArray(value)) return null;
	return value.flatMap((word: unknown) => {
		const known = typeof word === 'string' ? findOptionalConsent(word) : null;
		return known === null ? [] : [known];
	});
}

function readTenant(value: unknown): Tenant | null {
	const body = asRecord(value);
	if (body === null) return null;
	const { id, name, emailDomains } = body;
	if (
		typeof id !== 'string' ||
		typeof name !== 'string' ||
		!Array.isArray(emailDomains) ||
		!emailDomains.every((domain: unknown) => typeof domain === 'string')
	) {
		return null;
	}
	const optionalConsents = readOptionalConsents(body['optionalConsents']);
	return {
		id,
		name,
		emailDomains: emailDomains.map(String),
		...(optionalConsents === null ? {} : { optionalConsents })
	};
}

function readTenants(value: unknown): OrganizationTenants | null {
	const body = asRecord(value);
	if (body === null || !Array.isArray(body['partners'])) return null;
	const home = body['home'] === null ? null : readTenant(body['home']);
	const partners = body['partners'].map(readTenant);
	if ((body['home'] !== null && home === null) || !partners.every((tenant) => tenant !== null)) {
		return null;
	}
	return { home, partners };
}

function readPendingConnection(value: unknown): PendingConnection | null {
	const body = asRecord(value);
	if (body === null) return null;
	const { id, createdAt, expiresAt } = body;
	const role = readRole(body['role']);
	const failure = body['failure'] === null ? null : asRecord(body['failure']);
	if (
		typeof id !== 'string' ||
		role === null ||
		typeof createdAt !== 'string' ||
		typeof expiresAt !== 'string' ||
		(body['failure'] !== null &&
			(failure === null ||
				typeof failure['reason'] !== 'string' ||
				typeof failure['at'] !== 'string'))
	) {
		return null;
	}
	return {
		id,
		role,
		createdAt,
		expiresAt,
		failure:
			failure === null ? null : { reason: String(failure['reason']), at: String(failure['at']) }
	};
}

export function readTenantsOverview(body: unknown): TenantsOverview | null {
	const answer = asRecord(body);
	if (answer === null || !Array.isArray(answer['connections'])) return null;
	const bridge = answer['bridge'] === null ? null : asRecord(answer['bridge']);
	const tenants = readTenants(answer['tenants']);
	const connections = answer['connections'].map(readPendingConnection);
	const { appId } = answer;
	if (
		tenants === null ||
		typeof appId !== 'string' ||
		(answer['bridge'] !== null &&
			(bridge === null ||
				typeof bridge['state'] !== 'string' ||
				(bridge['failedStep'] !== null && typeof bridge['failedStep'] !== 'string'))) ||
		!connections.every((connection) => connection !== null)
	) {
		return null;
	}
	return {
		bridge:
			bridge === null
				? null
				: {
						state: String(bridge['state']),
						failedStep: bridge['failedStep'] === null ? null : String(bridge['failedStep'])
					},
		tenants,
		connections,
		appId
	};
}

function readGivenConnection(value: unknown): GivenConnection | null {
	const body = asRecord(value);
	const role = readRole(body?.['role']);
	if (
		body === null ||
		role === null ||
		typeof body['id'] !== 'string' ||
		typeof body['url'] !== 'string' ||
		typeof body['expiresAt'] !== 'string'
	) {
		return null;
	}
	return { id: body['id'], role, url: body['url'], expiresAt: body['expiresAt'] };
}

// How the platform answered an ask of a connection URL, by the status and the body it answered with,
// or null when it answered otherwise: a refusal of the person's token, an unexpected failure.
export function readConnectionAsk(status: number, body: unknown): ConnectionAsk | null {
	const answer = asRecord(body);
	if (answer === null) return null;
	if (status === 201) {
		const connection = readGivenConnection(answer['connection']);
		return connection === null ? null : { kind: 'asked', connection };
	}
	const { error } = answer;
	if (
		(status === 400 && error === 'invalid') ||
		(status === 404 && error === 'not found') ||
		(status === 409 &&
			(error === 'agreement required' || error === 'not running' || error === 'home tenant exists'))
	) {
		return { kind: 'refused', reason: error };
	}
	return null;
}

export function readConnectionRevocation(
	status: number,
	body: unknown
): ConnectionRevocation | null {
	const answer = asRecord(body);
	if (answer === null) return null;
	if (status === 200) return asRecord(answer['connection']) === null ? null : { kind: 'revoked' };
	const { error } = answer;
	if (status === 404 && error === 'not found') return { kind: 'refused', reason: 'not found' };
	if (status === 409 && (error === 'used' || error === 'expired' || error === 'revoked')) {
		return { kind: 'refused', reason: error };
	}
	return null;
}

function readProgress(value: unknown): TenantChangeProgress | null {
	return value === 'starting' || value === 'restarting' || value === 'waiting' ? value : null;
}

// What a disconnection leaves in the tenant: nothing is told of a correction. A word that a later platform
// adds is one this build cannot word, and is left out.
function readStaying(value: unknown): readonly StayingInTenant[] | null {
	if (value === undefined) return [];
	if (!Array.isArray(value)) return null;
	const staying: StayingInTenant[] = [];
	for (const item of value) {
		const entry = asRecord(item);
		if (entry === null) return null;
		if (entry['kind'] === 'app') {
			staying.push({ kind: 'app' });
		} else if (entry['kind'] === 'guest accounts') {
			const { count } = entry;
			if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return null;
			staying.push({ kind: 'guest accounts', count });
		}
	}
	return staying;
}

function readIssue(value: unknown): TenantIssue | null {
	const issue = asRecord(value);
	const field = findTenantValueName(issue?.['field']);
	const problem = findTenantValueProblem(issue?.['problem']);
	return field === null || problem === null ? null : { field, problem };
}

// How the platform ended a change of a tenant, by the status and the body it answered with, or null
// when it answered otherwise.
export function readTenantChange(status: number, body: unknown): TenantChange | null {
	const answer = asRecord(body);
	if (answer === null) return null;
	if (status === 200) {
		const progress = readProgress(answer['progress']);
		const staysInTenant = readStaying(answer['staysInTenant']);
		return progress === null || staysInTenant === null
			? null
			: { kind: 'saved', progress, staysInTenant };
	}
	const { error } = answer;
	if (status === 400 && error === 'invalid') {
		if (!Array.isArray(answer['issues'])) return null;
		const issues = answer['issues'].map(readIssue);
		return issues.every((issue) => issue !== null) ? { kind: 'invalid', issues } : null;
	}
	if (status === 404 && error === 'not found') return { kind: 'refused', reason: 'not found' };
	if (status === 409 && error === 'not running') return { kind: 'refused', reason: 'not running' };
	if (status === 502 && error === 'failed' && typeof answer['step'] === 'string') {
		return { kind: 'failed', step: answer['step'] };
	}
	return null;
}

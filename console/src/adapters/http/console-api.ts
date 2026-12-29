import ky, { HTTPError } from 'ky';

import { addAuthorization } from '@linagora/twake-oidc';

import { ConsoleApiError, type ConsoleApi } from '@/application/ports/console-api';
import { readAllowlist, readAllowlistChange, readDirectoryPage } from '@/adapters/http/allowlist';
import { readCredentials } from '@/adapters/http/credentials';
import { readBridgeCreation, readOrganizations } from '@/adapters/http/organizations';
import { makeTraceSearchParams, readTracePage } from '@/adapters/http/trace';
import type { AllowlistChange } from '@/domain/allowlist';
import {
	readConnectionAsk,
	readConnectionRevocation,
	readTenantChange,
	readTenantsOverview
} from '@/adapters/http/tenants';
import {
	ADMINS_WITHOUT_LIST,
	type AdminRole,
	type AdminStatus,
	type Bridge,
	type AdminsWithoutList,
	type OrganizationOverview,
	type OrganizationAdmin,
	type OrganizationAdmins,
	type OrganizationTenants,
	type Tenant
} from '@/domain/organization';
import { ROLES, type OrganizationRef, type Person, type Role } from '@/domain/person';

// An answer of the platform that is not what the console's API tells: the console cannot read it,
// which it shows as a platform that does not answer.
class UnreadableAnswer extends Error {}

type JsonObject = Readonly<Record<string, unknown>>;

function expectObject(value: unknown): JsonObject {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new UnreadableAnswer();
	}
	return Object.fromEntries(Object.entries(value));
}

function expectString(value: unknown): string {
	if (typeof value !== 'string') throw new UnreadableAnswer();
	return value;
}

function expectNullableString(value: unknown): string | null {
	return value === null ? null : expectString(value);
}

function expectItems<T>(value: unknown, parse: (item: unknown) => T): T[] {
	if (!Array.isArray(value)) throw new UnreadableAnswer();
	return value.map((item: unknown) => parse(item));
}

function isRole(value: string): value is Role {
	return (ROLES as readonly string[]).includes(value);
}

function parseOrganizationRef(value: unknown): OrganizationRef {
	const body = expectObject(value);
	return {
		id: expectString(body['id']),
		name: expectString(body['name']),
		domain: expectNullableString(body['domain'])
	};
}

// What GET /console/api/me answers (src/platform/console/session-routes.ts).
function parsePerson(value: unknown): Person {
	const body = expectObject(value);
	return {
		subject: expectString(body['subject']),
		email: expectString(body['email']),
		name: expectNullableString(body['name']),
		// A role this build does not know is a role of a later platform, which it cannot act on.
		roles: expectItems(body['roles'], expectString).filter(isRole),
		organizations: expectItems(body['organizations'], parseOrganizationRef)
	};
}

function parseBridge(value: unknown): Pick<Bridge, 'state'> | null {
	if (value === null) return null;
	return { state: expectString(expectObject(value)['state']) };
}

function parseTenant(value: unknown): Tenant {
	const body = expectObject(value);
	return {
		id: expectString(body['id']),
		name: expectString(body['name']),
		emailDomains: expectItems(body['emailDomains'], expectString)
	};
}

function parseTenants(value: unknown): OrganizationTenants {
	const body = expectObject(value);
	return {
		home: body['home'] === null ? null : parseTenant(body['home']),
		partners: expectItems(body['partners'], parseTenant)
	};
}

function isAdminsWithoutList(value: string): value is AdminsWithoutList {
	return (ADMINS_WITHOUT_LIST as readonly string[]).includes(value);
}

function isAdminRole(value: string): value is AdminRole {
	return value === 'owner' || value === 'admin';
}

function isAdminStatus(value: string): value is AdminStatus {
	return value === 'active' || value === 'disabled';
}

function parseAdmin(value: unknown): OrganizationAdmin {
	const body = expectObject(value);
	const role = expectString(body['role']);
	const status = expectString(body['status']);
	if (!isAdminRole(role) || !isAdminStatus(status)) throw new UnreadableAnswer();
	return {
		uid: expectString(body['uid']),
		displayName: expectString(body['displayName']),
		mail: expectNullableString(body['mail']),
		role,
		status
	};
}

function parseAdmins(value: unknown): OrganizationAdmins {
	const body = expectObject(value);
	const state = expectString(body['state']);
	if (isAdminsWithoutList(state)) return { state };
	if (state !== 'listed') throw new UnreadableAnswer();
	return { state, admins: expectItems(body['admins'], parseAdmin) };
}

// What GET /console/api/organizations/{id} answers (src/platform/console/organization-overview-routes.ts).
function parseOrganizationOverview(value: unknown): OrganizationOverview {
	const body = expectObject(value);
	return {
		id: expectString(body['id']),
		name: expectNullableString(body['name']),
		domain: expectNullableString(body['domain']),
		bridge: parseBridge(body['bridge']),
		tenants: parseTenants(body['tenants']),
		admins: parseAdmins(body['admins'])
	};
}

function toApiError(error: unknown): ConsoleApiError {
	if (error instanceof ConsoleApiError) return error;
	if (error instanceof UnreadableAnswer) return new ConsoleApiError(null, { cause: error });
	return new ConsoleApiError(error instanceof HTTPError ? error.response.status : null, {
		cause: error
	});
}

// How long the console waits for the platform to answer a change. The platform answers once the
// bridge runs with it, after the changes that were asked before, and waits up to ten minutes for a
// bridge to be ready: ky's ten seconds would say that a platform which works does not answer. A
// change of the tenants takes the same turn, and a disconnection of the home tenant answers once the
// links it ends have ended.
const CHANGE_TIMEOUT_MS = 11 * 60 * 1_000;

// The shared package's ky hook hands the access token to this API alone; ky 2's hooks take a state
// that holds the request, where the package's takes the request. The package's hook that signs in
// again on a 401 stays unused: a platform that refuses every token, as with a wrong audience, would
// send the page round the SSO for ever, so the console shows a page that offers to sign in again.
export function makeConsoleApi(apiUrl: string): ConsoleApi {
	const http = ky.create({
		prefix: apiUrl,
		retry: 0,
		hooks: {
			beforeRequest: [
				({ request }) => {
					addAuthorization(request);
				}
			]
		}
	});
	// A change of an allowlist's entry, which the platform answers as it words how it ended: only the
	// answers the console cannot read, a refused token among them, are errors.
	const changeEntry = async (
		method: 'put' | 'delete',
		organizationId: string,
		matrixUserId: string,
		values?: object
	): Promise<AllowlistChange> => {
		let answer: Response;
		try {
			answer = await http(
				`organizations/${encodeURIComponent(organizationId)}/allowlist/${encodeURIComponent(matrixUserId)}`,
				{
					method,
					throwHttpErrors: false,
					timeout: CHANGE_TIMEOUT_MS,
					...(values === undefined ? {} : { json: values })
				}
			);
		} catch (error: unknown) {
			throw toApiError(error);
		}
		const body: unknown = await answer.json().catch(() => null);
		const change = readAllowlistChange(answer.status, body);
		if (change === null) throw new ConsoleApiError(answer.status);
		return change;
	};
	// A call whose refusals are answers: its status and its body, whatever the status. Only a call that
	// the platform does not answer at all fails here, and one that gives up after the longest wait is
	// told as one that may go on.
	const send = async (
		method: 'POST' | 'PUT' | 'DELETE',
		path: string,
		json?: unknown
	): Promise<{ readonly status: number; readonly body: unknown }> => {
		let answer: Response;
		try {
			answer = await http(path, {
				method,
				timeout: CHANGE_TIMEOUT_MS,
				throwHttpErrors: false,
				...(json === undefined ? {} : { json })
			});
		} catch (error: unknown) {
			throw toApiError(error);
		}
		return { status: answer.status, body: await answer.json().catch(() => null) };
	};
	return {
		fetchPerson: async () => {
			try {
				return parsePerson(await http.get('me').json());
			} catch (error: unknown) {
				throw toApiError(error);
			}
		},
		fetchOrganizationOverview: async (organizationId) => {
			try {
				return parseOrganizationOverview(
					await http.get(`organizations/${encodeURIComponent(organizationId)}`).json()
				);
			} catch (error: unknown) {
				throw toApiError(error);
			}
		},
		endSession: async () => {
			try {
				await http.post('logout');
			} catch (error: unknown) {
				throw toApiError(error);
			}
		},
		listOrganizations: async () => {
			try {
				const organizations = readOrganizations(await http.get('organizations').json());
				if (organizations === null) throw new ConsoleApiError(null);
				return organizations;
			} catch (error: unknown) {
				throw toApiError(error);
			}
		},
		// The platform's refusals and failures of a creation are answers the console words itself, so
		// that only the ones it cannot read, a refused token among them, are errors.
		createBridge: async (organizationId, values) => {
			let answer: Response;
			try {
				answer = await http.post(`organizations/${encodeURIComponent(organizationId)}/bridge`, {
					json: values,
					throwHttpErrors: false
				});
			} catch (error: unknown) {
				throw toApiError(error);
			}
			const body: unknown = await answer.json().catch(() => null);
			const creation = readBridgeCreation(answer.status, body);
			if (creation === null) throw new ConsoleApiError(answer.status);
			return creation;
		},
		fetchTrace: async (query) => {
			try {
				const searchParams = makeTraceSearchParams(query);
				const page = readTracePage(await http.get('trace', { searchParams }).json());
				if (page === null) throw new ConsoleApiError(null);
				return page;
			} catch (error: unknown) {
				throw toApiError(error);
			}
		},
		fetchCredentials: async () => {
			try {
				const credentials = readCredentials(await http.get('credentials').json());
				if (credentials === null) throw new ConsoleApiError(null);
				return credentials;
			} catch (error: unknown) {
				throw toApiError(error);
			}
		},
		fetchAllowlist: async (organizationId) => {
			try {
				const allowlist = readAllowlist(
					await http.get(`organizations/${encodeURIComponent(organizationId)}/allowlist`).json()
				);
				if (allowlist === null) throw new ConsoleApiError(null);
				return allowlist;
			} catch (error: unknown) {
				throw toApiError(error);
			}
		},
		fetchOrganizationTenants: async (organizationId) => {
			try {
				const overview = readTenantsOverview(
					await http.get(`organizations/${encodeURIComponent(organizationId)}/tenants`).json()
				);
				if (overview === null) throw new ConsoleApiError(null);
				return overview;
			} catch (error: unknown) {
				throw toApiError(error);
			}
		},
		searchDirectory: async (organizationId, text, page) => {
			try {
				const found = readDirectoryPage(
					await http
						.get(`organizations/${encodeURIComponent(organizationId)}/directory`, {
							searchParams: { q: text, page }
						})
						.json()
				);
				if (found === null) throw new ConsoleApiError(null);
				return found;
			} catch (error: unknown) {
				throw toApiError(error);
			}
		},
		saveAllowlistEntry: (organizationId, matrixUserId, values) =>
			changeEntry('put', organizationId, matrixUserId, values),
		removeAllowlistEntry: (organizationId, matrixUserId) =>
			changeEntry('delete', organizationId, matrixUserId),
		// The platform's refusals of a change of the tenants are answers the console words itself, so
		// that only the ones it cannot read, a refused token among them, are errors.
		askConnection: async (organizationId, role) => {
			const { status, body } = await send(
				'POST',
				`organizations/${encodeURIComponent(organizationId)}/connections`,
				{ role }
			);
			const asked = readConnectionAsk(status, body);
			if (asked === null) throw new ConsoleApiError(status);
			return asked;
		},
		revokeConnection: async (organizationId, connectionId) => {
			const { status, body } = await send(
				'DELETE',
				`organizations/${encodeURIComponent(organizationId)}/connections/${encodeURIComponent(connectionId)}`
			);
			const revoked = readConnectionRevocation(status, body);
			if (revoked === null) throw new ConsoleApiError(status);
			return revoked;
		},
		correctTenant: async (organizationId, tenantId, values) => {
			const { status, body } = await send(
				'PUT',
				`organizations/${encodeURIComponent(organizationId)}/tenants/${encodeURIComponent(tenantId)}`,
				values
			);
			const change = readTenantChange(status, body);
			if (change === null) throw new ConsoleApiError(status);
			return change;
		},
		disconnectTenant: async (organizationId, tenantId) => {
			const { status, body } = await send(
				'DELETE',
				`organizations/${encodeURIComponent(organizationId)}/tenants/${encodeURIComponent(tenantId)}`
			);
			const change = readTenantChange(status, body);
			if (change === null) throw new ConsoleApiError(status);
			return change;
		}
	};
}

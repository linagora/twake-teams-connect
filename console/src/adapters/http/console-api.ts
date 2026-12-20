import ky, { HTTPError } from 'ky';

import { addAuthorization } from '@linagora/twake-oidc';

import { ConsoleApiError, type ConsoleApi } from '@/application/ports/console-api';
import { readBridgeCreation, readOrganizations } from '@/adapters/http/organizations';
import { ROLES, type Person, type Role } from '@/domain/person';

// What GET /console/api/me answers (src/platform/console/session-routes.ts).
interface MeResponse {
	readonly subject: string;
	readonly email: string;
	readonly name: string | null;
	readonly roles: readonly string[];
	readonly organizations: readonly string[];
}

function isStringArray(value: unknown): value is readonly string[] {
	return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isMeResponse(value: unknown): value is MeResponse {
	if (typeof value !== 'object' || value === null) return false;
	const body = value as Record<string, unknown>;
	return (
		typeof body['subject'] === 'string' &&
		typeof body['email'] === 'string' &&
		(typeof body['name'] === 'string' || body['name'] === null) &&
		isStringArray(body['roles']) &&
		isStringArray(body['organizations'])
	);
}

function isRole(value: string): value is Role {
	return (ROLES as readonly string[]).includes(value);
}

function toPerson(body: MeResponse): Person {
	return {
		subject: body.subject,
		email: body.email,
		name: body.name,
		// A role this build does not know is a role of a later platform, which it cannot act on.
		roles: body.roles.filter(isRole),
		organizations: body.organizations
	};
}

function toApiError(error: unknown): ConsoleApiError {
	if (error instanceof ConsoleApiError) return error;
	return new ConsoleApiError(error instanceof HTTPError ? error.response.status : null, {
		cause: error
	});
}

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
	return {
		fetchPerson: async () => {
			try {
				const body: unknown = await http.get('me').json();
				if (!isMeResponse(body)) throw new ConsoleApiError(null);
				return toPerson(body);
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
		}
	};
}

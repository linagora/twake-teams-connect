import { randomBytes, randomUUID } from 'node:crypto';

import type { ServiceEnv } from './service-process.js';
import { SERVER_NAME } from './synapse.js';

export interface TestTenant {
	readonly id: string;
	readonly name: string;
	readonly emailDomain: string;
}

// An internal user on the allowlist: a Matrix account to register under that localpart, and the
// address their Teams accounts carry, in the home tenant and as a guest in the partner tenant.
export interface AllowlistedUser {
	readonly name: string;
	readonly matrixUserId: string;
	readonly localpart: string;
	readonly email: string;
	readonly tenants: readonly TestTenant[];
}

export interface TestTeams {
	readonly home: TestTenant;
	readonly partner: TestTenant;
	readonly allowlist: readonly AllowlistedUser[];
	readonly clientId: string;
	readonly clientSecret: string;
	readonly encryptionKey: string;
	readonly twakeChatUrl: string;
}

export function makeTestTeams(
	names: readonly string[],
	clientSecret = randomBytes(32).toString('hex')
): TestTeams {
	const home = { id: randomUUID(), name: 'Contoso', emailDomain: 'contoso.test' };
	const partner = { id: randomUUID(), name: 'Fabrikam', emailDomain: 'fabrikam.test' };
	return {
		home,
		partner,
		allowlist: names.map((name) => {
			const localpart = `${name}-${randomUUID().slice(0, 8)}`;
			return {
				name,
				matrixUserId: `@${localpart}:${SERVER_NAME}`,
				localpart,
				email: `${localpart}@${home.emailDomain}`,
				tenants: [home, partner]
			};
		}),
		clientId: randomUUID(),
		clientSecret,
		encryptionKey: randomBytes(32).toString('base64'),
		twakeChatUrl: 'https://chat.example.org/'
	};
}

// A tenant as TENANTS declares it.
export function toTenantSetting(tenant: TestTenant, id: string = tenant.id): object {
	return { id, name: tenant.name, emailDomains: [tenant.emailDomain] };
}

// The settings of the Teams side, the simulator's, without its ports and public addresses.
export function makeTeamsEnv(teams: TestTeams): ServiceEnv {
	return {
		TWAKE_CHAT_URL: teams.twakeChatUrl,
		TEAMS_ADAPTER: 'simulator',
		MICROSOFT_CLIENT_ID: teams.clientId,
		MICROSOFT_CLIENT_SECRET: teams.clientSecret,
		TOKEN_ENCRYPTION_KEY: teams.encryptionKey,
		// A tenant id is a GUID, whatever its case: the partner's is set in capitals, so that every
		// test that links it checks the bridge matches ids whatever their case.
		TENANTS: JSON.stringify({
			home: toTenantSetting(teams.home, teams.home.id),
			partners: [toTenantSetting(teams.partner, teams.partner.id.toUpperCase())]
		}),
		ALLOWLIST: JSON.stringify(teams.allowlist.map(toAllowlistSetting))
	};
}

export function toAllowlistSetting(user: AllowlistedUser): object {
	return {
		matrixUserId: user.matrixUserId,
		email: user.email,
		tenants: user.tenants.map((tenant) => tenant.name)
	};
}

import type { InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import type { ConnectionRevocation, ConsoleApi } from '@/application/ports/console-api';

export interface RevokeConnectionDeps {
	readonly api: ConsoleApi;
	readonly analytics: Analytics;
}

export interface RevokeConnectionInput {
	readonly organizationId: string;
	readonly connectionId: string;
	readonly input: InputKind;
}

// Revokes a connection URL that no tenant admin used yet, and reports how it ended. A platform that
// does not answer fails the call, as any other.
export async function revokeConnection(
	{ api, analytics }: RevokeConnectionDeps,
	{ organizationId, connectionId, input }: RevokeConnectionInput
): Promise<ConnectionRevocation> {
	analytics.track({ name: 'connection_url_revoke_submitted', input });
	let revocation: ConnectionRevocation;
	try {
		revocation = await api.revokeConnection(organizationId, connectionId);
	} catch (error: unknown) {
		analytics.track({ name: 'connection_url_revoke_failed', code: 'platform' });
		throw error;
	}
	analytics.track(
		revocation.kind === 'revoked'
			? { name: 'connection_url_revoke_succeeded' }
			: { name: 'connection_url_revoke_failed', code: 'refused' }
	);
	return revocation;
}

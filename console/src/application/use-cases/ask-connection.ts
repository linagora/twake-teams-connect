import type { InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import type { ConnectionAsk, ConsoleApi } from '@/application/ports/console-api';
import type { ConnectionRole } from '@/domain/tenants';

export interface AskConnectionDeps {
	readonly api: ConsoleApi;
	readonly analytics: Analytics;
}

export interface AskConnectionInput {
	readonly organizationId: string;
	readonly role: ConnectionRole;
	readonly input: InputKind;
}

// Asks the platform for a connection URL for a tenant in its role, which it gives once, and reports
// how it ended. A platform that does not answer fails the call, as any other.
export async function askConnection(
	{ api, analytics }: AskConnectionDeps,
	{ organizationId, role, input }: AskConnectionInput
): Promise<ConnectionAsk> {
	analytics.track({ name: 'connection_url_ask_submitted', role, input });
	let asked: ConnectionAsk;
	try {
		asked = await api.askConnection(organizationId, role);
	} catch (error: unknown) {
		analytics.track({ name: 'connection_url_ask_failed', code: 'platform' });
		throw error;
	}
	analytics.track(
		asked.kind === 'asked'
			? { name: 'connection_url_ask_succeeded', role }
			: { name: 'connection_url_ask_failed', code: 'refused' }
	);
	return asked;
}

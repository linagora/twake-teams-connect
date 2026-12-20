import type { CreationFailureCode, InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import type { BridgeCreation, ConsoleApi } from '@/application/ports/console-api';
import { trimBridgeValues, type BridgeValues } from '@/domain/organization';

export interface CreateBridgeDeps {
	readonly api: ConsoleApi;
	readonly analytics: Analytics;
}

export interface CreateBridgeInput {
	readonly organizationId: string;
	readonly values: BridgeValues;
	readonly input: InputKind;
}

// The steps the platform stops a creation at before its own, which the analytics tell apart.
const HOMESERVER_STEP = 'homeserver';
const CONTROL_PLANE_STEP = 'control plane';

function computeFailureCode(
	creation: Exclude<BridgeCreation, { kind: 'created' }>
): CreationFailureCode {
	if (creation.kind !== 'failed') return 'refused';
	if (creation.step === HOMESERVER_STEP) return 'homeserver';
	return creation.step === CONTROL_PLANE_STEP ? 'control_plane' : 'step';
}

// Asks the platform for the organization's bridge with the values the person gave, and reports how
// it ended. A platform that does not answer fails the call, as any other.
export async function createBridge(
	{ api, analytics }: CreateBridgeDeps,
	{ organizationId, values, input }: CreateBridgeInput
): Promise<BridgeCreation> {
	analytics.track({ name: 'bridge_creation_submitted', input });
	let creation: BridgeCreation;
	try {
		creation = await api.createBridge(organizationId, trimBridgeValues(values));
	} catch (error: unknown) {
		analytics.track({ name: 'bridge_creation_failed', code: 'platform' });
		throw error;
	}
	analytics.track(
		creation.kind === 'created'
			? { name: 'bridge_creation_succeeded' }
			: { name: 'bridge_creation_failed', code: computeFailureCode(creation) }
	);
	return creation;
}

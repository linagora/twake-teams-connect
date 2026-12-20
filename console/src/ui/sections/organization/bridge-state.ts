import type { BridgeState } from '@/domain/organization';
import type { MessageKey } from '@/ui/i18n/messages';

// What a state means to the organization's admin, in a sentence. A state that this console does not
// word, and a deleted bridge, which an organization's screen never meets, have none.
export const BRIDGE_STATE_DESCRIPTIONS: Readonly<Partial<Record<BridgeState, MessageKey>>> = {
	creating: 'organization.bridge.state.creating.description',
	'waiting for its home tenant': 'organization.bridge.state.waiting.description',
	running: 'organization.bridge.state.running.description',
	failing: 'organization.bridge.state.failing.description',
	deleting: 'organization.bridge.state.deleting.description'
};

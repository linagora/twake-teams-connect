import { BRIDGE_STATES, type BridgeState } from '../schema.js';
import type { BridgeStatus } from './processes.js';

// A bridge's state as the platform admins see it: its own, or `failing` for a running bridge whose
// process keeps exiting.
export const BRIDGE_VIEW_STATES = [...BRIDGE_STATES, 'failing'] as const;
export type BridgeViewState = (typeof BRIDGE_VIEW_STATES)[number];

export function computeBridgeState(state: BridgeState, status: BridgeStatus): BridgeViewState {
	return state === 'running' && status.failing ? 'failing' : state;
}

// How many bridges are in each state, every state included, so that a state no bridge is in
// any longer counts none.
export function computeBridgeStateCounts(
	states: readonly BridgeViewState[]
): ReadonlyArray<{ readonly state: BridgeViewState; readonly count: number }> {
	return BRIDGE_VIEW_STATES.map((state) => ({
		state,
		count: states.filter((each) => each === state).length
	}));
}

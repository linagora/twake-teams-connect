import { isBridgeId } from './store.js';

// Each bridge of the platform starts its sign-ins' states with its id and a dot, by which the
// platform's one sign-in callback finds the bridge a callback goes to.
export function makeStatePrefix(bridgeId: string): string {
	return `${bridgeId}.`;
}

// The bridge whose id starts the state, or null for a state no bridge of the platform made.
export function findStateBridgeId(state: string): string | null {
	const dot = state.indexOf('.');
	const bridgeId = dot < 0 ? '' : state.slice(0, dot);
	return isBridgeId(bridgeId) ? bridgeId : null;
}

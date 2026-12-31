import { z } from 'zod';

import { httpUrl } from '../../config.js';
import { checkHomeserver } from '../organizations/homeserver.js';
import { WAITING_FOR_HOME_TENANT } from '../schema.js';
import type { BridgeRunnerDeps } from './creation.js';
import {
	computeAddressFromPattern,
	decideFollowsPattern,
	isSameAddress
} from './homeserver-url.js';
import {
	findBridge,
	saveChosenHomeserverUrl,
	type BridgeRow,
	type ChosenHomeserverUrl
} from './store.js';
import { saveAndRestart, toChangeIssue, type ChangeResult } from './tenants-and-allowlist.js';

// What a platform admin asks: another address, or the pattern's, and nothing else, so that a
// mistyped key changes nothing. A creation takes an address in the same form.
const homeserverUrlRequestSchema = z
	.strictObject({
		homeserverUrl: httpUrl.optional(),
		followPattern: z.literal(true).optional()
	})
	.refine(
		({ homeserverUrl, followPattern }) =>
			(homeserverUrl === undefined) !== (followPattern === undefined),
		{ error: 'Give a homeserverUrl or followPattern, and not both' }
	);

const NO_ADDRESS_FROM_PATTERN =
	'The platform has no pattern that gives this bridge an http(s) homeserver address';

// Sets the address a bridge reaches its homeserver at, or has it follow the pattern again. The
// bridge stays the one it was: its database, registrations, tokens and links, since the address is
// no part of its registrations, and its server name never changes. An address that is the pattern's
// makes the bridge follow the pattern, as a creation decides; any other is the platform admin's, and
// no change of the pattern moves it. An address that answers no list of versions is refused before
// anything stops. A running bridge's process starts again with the address, which the bridge reads
// as it starts; a bridge that waits for its home tenant has no process, and starts with the address
// it holds. A bridge that has the address asked starts nothing again, and only changes whether it
// follows the pattern.
export function changeHomeserverUrl(
	deps: BridgeRunnerDeps,
	bridgeId: string,
	request: unknown
): Promise<ChangeResult> {
	return deps.locks.run(bridgeId, async () => {
		const bridge = await findBridge(deps.database, bridgeId);
		if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
		const isWaiting = bridge.state === WAITING_FOR_HOME_TENANT;
		if (bridge.state !== 'running' && !isWaiting) return { kind: 'not running', bridge };
		const asked = homeserverUrlRequestSchema.safeParse(request);
		if (!asked.success) {
			return { kind: 'invalid', issues: asked.error.issues.map(toChangeIssue) };
		}
		const chosen = choose(deps.config.organizationPatterns.homeserverUrl, bridge, asked.data);
		if (chosen === null) {
			return {
				kind: 'invalid',
				issues: [{ path: 'followPattern', message: NO_ADDRESS_FROM_PATTERN }]
			};
		}
		if (isSameAddress(chosen.homeserverUrl, bridge.homeserverUrl)) {
			// The bridge reaches its homeserver where it did: the address is kept as it is held, and only
			// whether the bridge follows the pattern may change.
			if (chosen.followsPattern === bridge.homeserverUrlFollowsPattern) {
				return { kind: 'changed', bridge, before: bridge };
			}
			return saveWithoutRestart(deps, bridge, { ...chosen, homeserverUrl: bridge.homeserverUrl });
		}
		// The check is the creation's: the list of versions that any homeserver gives, asked with no
		// credential, so that the bridge's token reaches no address before the platform knows it is a
		// homeserver. It does not tell whose homeserver it is: the bridge's own start does.
		const checked = await checkHomeserver(chosen.homeserverUrl);
		if (!checked.ok) {
			return { kind: 'failed', bridge, before: bridge, step: 'homeserver', reason: checked.reason };
		}
		if (isWaiting) return saveWithoutRestart(deps, bridge, chosen);
		return saveAndRestart(deps, bridge, { name: 'homeserver-url', isUnchanged: false }, () =>
			saveChosenHomeserverUrl(deps.database, bridge.id, chosen)
		);
	});
}

// The address that the request chooses for the bridge, or null when it asks for the pattern's and
// the pattern gives the bridge none.
function choose(
	pattern: string | null,
	bridge: BridgeRow,
	asked: { readonly homeserverUrl?: string | undefined }
): ChosenHomeserverUrl | null {
	if (asked.homeserverUrl !== undefined) {
		// An address typed while no pattern is set is the platform admin's too: it stays until they ask
		// for the pattern's.
		const followsPattern =
			decideFollowsPattern(pattern, { ...bridge, homeserverUrl: asked.homeserverUrl }) === true;
		return { homeserverUrl: asked.homeserverUrl, followsPattern };
	}
	const homeserverUrl = computeAddressFromPattern(pattern, bridge);
	return homeserverUrl === null ? null : { homeserverUrl, followsPattern: true };
}

// Saves what the platform admin chose where no process starts again: a bridge that waits for its
// home tenant has none, and one that has the address already keeps the one it runs with.
async function saveWithoutRestart(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	chosen: ChosenHomeserverUrl
): Promise<ChangeResult> {
	const saved = await saveChosenHomeserverUrl(deps.database, bridge.id, chosen);
	return saved === null
		? { kind: 'not running', bridge }
		: { kind: 'changed', bridge: saved, before: bridge };
}

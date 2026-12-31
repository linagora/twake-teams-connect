import { httpUrl } from '../../config.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { fillPattern } from '../organizations/patterns.js';
import { listBridgesToFollowPattern, saveFollowsPattern, saveHomeserverUrl } from './store.js';

// What the pattern needs of an organization's bridge: the organization's id, and the server name for
// `{domain}`, which the console proposes as the domain the organization's Twake Chat is deployed for
// (console/organizations.ts).
interface PatternOrganization {
	readonly organizationId: string;
	readonly serverName: string;
}

// The address the pattern gives the bridge, or null without a pattern or when the pattern gives
// these values no http(s) address, as a server name with a port would not in a host.
export function computeAddressFromPattern(
	pattern: string | null,
	organization: PatternOrganization
): string | null {
	if (pattern === null) return null;
	const address = fillPattern(pattern, {
		organization: organization.organizationId,
		domain: organization.serverName
	});
	return httpUrl.safeParse(address).success ? address : null;
}

// A trailing slash does not make another address.
export function isSameAddress(first: string, second: string): boolean {
	return first.replace(/\/+$/, '') === second.replace(/\/+$/, '');
}

// Whether the address a bridge has is the one the pattern gives it.
function isAddressFromPattern(
	pattern: string,
	bridge: PatternOrganization & { readonly homeserverUrl: string }
): boolean {
	const address = computeAddressFromPattern(pattern, bridge);
	return address !== null && isSameAddress(address, bridge.homeserverUrl);
}

// What a creation saves of whether its bridge follows the pattern: yes when the address is the
// pattern's, no for an address a platform admin typed, which differs and is theirs to keep, and
// nothing while no pattern is set, as for a bridge made before the platform kept it, since nothing
// tells then where the address came from.
export function decideFollowsPattern(
	pattern: string | null,
	bridge: PatternOrganization & { readonly homeserverUrl: string }
): boolean | null {
	return pattern === null ? null : isAddressFromPattern(pattern, bridge);
}

// Gives each bridge that follows the pattern the address the pattern gives it now. It runs before any
// bridge starts, so that each starts at its organization's homeserver as it is now, with the database,
// the registrations and the links it had. A bridge made before the platform kept whether it follows
// does from the first start at which its address is the pattern's: the pattern that gave it the
// address is not known any longer, so an address that differs may be a typed one.
export async function followHomeserverPattern(
	database: DatabaseHandle,
	pattern: string | null,
	logger: Logger
): Promise<void> {
	if (pattern === null) return;
	for (const bridge of await listBridgesToFollowPattern(database)) {
		const ids = { bridge: bridge.id, organization: bridge.organizationId };
		if (bridge.homeserverUrlFollowsPattern === null) {
			if (isAddressFromPattern(pattern, bridge)) {
				await saveFollowsPattern(database, bridge.id);
				logger.info(ids, 'bridge made earlier follows its homeserver pattern');
			}
			continue;
		}
		const address = computeAddressFromPattern(pattern, bridge);
		if (address === null) {
			logger.warn(ids, 'the pattern gives the bridge no homeserver address, which stays as it is');
			continue;
		}
		if (isSameAddress(address, bridge.homeserverUrl)) continue;
		await saveHomeserverUrl(database, bridge.id, address);
		logger.info(ids, 'bridge homeserver address changed with its pattern');
	}
}

import { inArray } from 'drizzle-orm';

import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { enqueueReviewsOfEndedLinks } from '../room-reviews/queue.js';
import type { EndedSubscription } from '../subscription/calls.js';
import { findAllowedTenant, type Allowlist } from './allowlist.js';
import { endLinks, type EndedLink } from './ends.js';
import { links } from './schema.js';

export interface AllowlistEndsDeps {
	readonly database: DatabaseHandle;
	readonly allowlist: Allowlist;
	readonly logger: Logger;
	readonly deleteEndedSubscriptions: (ended: readonly EndedSubscription[]) => Promise<void>;
}

// At the bridge's start, before it takes any request: each link whose internal user is no longer
// on the allowlist, or whose tenant their entry no longer names, ends as an unlink does, and the
// bridge bot tells its user in the direct chat where it confirmed the link, once the homeserver
// outbox runs. The allowlist changes only when the bridge starts again, as on the platform, which
// starts it again at each change (#17, spec #234). The subscriptions go at Graph before the bridge
// is ready, so that a bridge stopped once ready, as the platform stops one it deletes, cut none
// of their deletions short. The portal rooms those users may leave are queued for review in the
// same transaction, and a worker sees to them once the bridge runs.
export async function endLinksTheAllowlistNoLongerAllows(deps: AllowlistEndsDeps): Promise<void> {
	const existing = await deps.database.db
		.select({ id: links.id, matrixUserId: links.matrixUserId, tenantId: links.tenantId })
		.from(links);
	const disallowedIds = existing
		.filter((link) => findAllowedTenant(deps.allowlist, link.matrixUserId, link.tenantId) === null)
		.map((link) => link.id);
	if (disallowedIds.length === 0) return;
	const ended = await deps.database.db.transaction(async (tx) => {
		const endedLinks = await endLinks(tx, inArray(links.id, disallowedIds));
		await enqueueReviewsOfEndedLinks(tx, endedLinks.links);
		for (const [roomId, { matrixUserId, tenants }] of groupTenantsByRoom(
			deps.allowlist,
			endedLinks.links
		)) {
			await enqueueHomeserverAction(tx, {
				kind: 'notice',
				roomId,
				notice: { kind: 'linksEndedByAllowlist', tenants },
				audience: { kind: 'person', matrixUserId }
			});
		}
		return endedLinks;
	});
	if (ended.links.length === 0) return;
	deps.logger.info({ links: ended.links.length }, 'links the allowlist no longer allows ended');
	await deps.deleteEndedSubscriptions(ended.subscriptions);
}

// The internal user whose direct chat it is, and the tenants of the links the bridge bot confirmed
// there that ended: a tenant the bridge no longer declares has no name.
interface EndedTenants {
	readonly matrixUserId: string;
	readonly tenants: (string | null)[];
}

// One notice per direct chat.
function groupTenantsByRoom(
	allowlist: Allowlist,
	endedLinks: readonly EndedLink[]
): Map<string, EndedTenants> {
	const byRoom = new Map<string, EndedTenants>();
	for (const link of endedLinks) {
		const room = byRoom.get(link.roomId) ?? { matrixUserId: link.matrixUserId, tenants: [] };
		room.tenants.push(allowlist.findTenant(link.tenantId)?.name ?? null);
		byRoom.set(link.roomId, room);
	}
	return byRoom;
}

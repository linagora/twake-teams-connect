import { and, eq, isNull } from 'drizzle-orm';

import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { LinkBreakReason } from '../../notices.js';
import { links } from './schema.js';
import { saveSignInUrl } from './sign-in-urls.js';

// What the bridge bot's notices about a link need, in the direct chat where it confirmed the link.
export interface LinkNoticeSettings {
	// Where browsers reach the bridge, for the sign-in URL that relinks a broken link.
	readonly publicUrl: string;
	// The name the bridge bot gives the tenant.
	readonly findTenantName: (tenantId: string) => string;
	// A notice waits in the homeserver outbox.
	readonly onNoticeQueued: () => void;
}

export interface LinkBreakDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	readonly linkNotices: LinkNoticeSettings;
}

// Marks the link broken, once, however many workers met the refusal: the bridge bot then sends its
// user, in the direct chat where it confirmed the link, a notice that names the tenant, says why it
// broke, and gives a new sign-in URL for it.
export async function breakLink(
	deps: LinkBreakDeps,
	link: typeof links.$inferSelect,
	ids: LogIds,
	reason: LinkBreakReason
): Promise<void> {
	const { publicUrl, findTenantName, onNoticeQueued } = deps.linkNotices;
	const broke = await deps.database.db.transaction(async (tx) => {
		const [broken] = await tx
			.update(links)
			.set({ brokenAt: new Date() })
			.where(and(eq(links.id, link.id), isNull(links.brokenAt)))
			.returning({ id: links.id });
		if (broken === undefined) return false;
		const { matrixUserId, tenantId, roomId } = link;
		const url = await saveSignInUrl(tx, publicUrl, { matrixUserId, tenantId, roomId });
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId,
			notice: { kind: 'linkBroken', tenant: findTenantName(tenantId), url, reason },
			audience: { kind: 'person', matrixUserId }
		});
		return true;
	});
	if (!broke) return;
	onNoticeQueued();
	deps.logger.info({ ...ids, reason }, 'link broken');
}

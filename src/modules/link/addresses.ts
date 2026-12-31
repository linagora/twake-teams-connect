import { and, eq, isNull } from 'drizzle-orm';

import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import type { LinkAccess } from '../../product/port.js';
import { countRateLimited, makeFailedCall, type FailedCall } from '../bridging/retry.js';
import { refreshLinkAccess, type LinkAccessDeps } from './access.js';
import { findAllowedTenant, isSameAddress, type Allowlist } from './allowlist.js';
import { links } from './schema.js';

const ADDRESS_LOCK = 'twake-teams-connect:link-addresses';
// The allowlist changes only when the bridge starts again, and the first pass comes then: the
// others take up what a failed call left, longer after it than any wait Microsoft asked for.
const POLL_INTERVAL_MS = 10 * 60_000;

export interface LinkAddressDeps extends LinkAccessDeps {
	readonly allowlist: Allowlist;
	readonly stuckAfterMs: number;
	readonly onNoticeQueued: () => void;
}

interface LinkToCheck {
	readonly linkId: string;
	readonly tenantName: string;
	readonly entryEmail: string;
	// Whether the account of the entry's address may be linked: its tenant is not being prepared for
	// the user (#386).
	readonly isEntryAccountReady: boolean;
}

// The address of a link's account when it is not its user's on the allowlist, or null: for the same
// address, and for a link whose account's address the bridge has not read yet.
export function findOtherAddress(accountEmail: string | null, entryEmail: string): string | null {
	return accountEmail === null || isSameAddress(accountEmail, entryEmail) ? null : accountEmail;
}

// An allowlist entry may come to name another address than the one its user linked with: an admin
// corrected it, or a partner tenant invited them again at another one. The link goes on, since an
// entry holds one address for every tenant it names, and only its user knows whether the account is
// the right one. The bridge tells of it: `status` and the platform for as long as it lasts, and the
// bridge bot once, in the direct chat where it confirmed the link, when the user can move to the
// account of the entry's address: a user who removes their link before it is ready is left without
// one. It first asks Microsoft which address the account carries now: when the address of an account
// changes in its tenant, the entry follows it, and the link is still with the right account.
export function makeLinkAddressWorker(deps: LinkAddressDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: ADDRESS_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'link address pass failed',
		runPass: async (isStopping) => {
			const isOver = makePassDeadline(deps.stuckAfterMs, isStopping);
			for (const link of await fetchLinksToCheck(deps)) {
				if (isOver()) return;
				await checkAddress(deps, link);
			}
		}
	});
}

// The links whose account's address the bridge does not know, and those whose user it has to tell
// that it is another than the entry's. A broken link takes the account of the entry's address at its
// relink.
async function fetchLinksToCheck(deps: LinkAddressDeps): Promise<LinkToCheck[]> {
	const rows = await deps.database.db
		.select({
			linkId: links.id,
			matrixUserId: links.matrixUserId,
			tenantId: links.tenantId,
			accountEmail: links.accountEmail,
			toldEmail: links.toldEmail
		})
		.from(links)
		.where(isNull(links.brokenAt))
		.orderBy(links.linkedAt);
	return rows.flatMap(({ linkId, matrixUserId, tenantId, accountEmail, toldEmail }) => {
		const allowed = findAllowedTenant(deps.allowlist, matrixUserId, tenantId);
		if (allowed === null) return [];
		const entryEmail = allowed.user.email;
		const isEntryAccountReady = !allowed.user.preparingTenantIds.has(tenantId);
		const isTold = toldEmail !== null && isSameAddress(toldEmail, entryEmail);
		const isSettled =
			accountEmail !== null &&
			(findOtherAddress(accountEmail, entryEmail) === null || isTold || !isEntryAccountReady);
		return isSettled
			? []
			: [{ linkId, tenantName: allowed.tenant.name, entryEmail, isEntryAccountReady }];
	});
}

async function checkAddress(deps: LinkAddressDeps, link: LinkToCheck): Promise<void> {
	const ids: LogIds = { linkId: link.linkId };
	try {
		const fresh = await refreshLinkAccess(deps, link.linkId, ids);
		if (fresh.kind === 'ended') return;
		if (fresh.kind === 'failed') {
			leaveForNextPass(deps, ids, makeFailedCall('refreshAccess', fresh));
			return;
		}
		const read = await deps.adapter.readAccountEmail(fresh.access);
		if (!read.ok) {
			const call = makeFailedCall('readAccountEmail', read);
			countRateLimited(deps.metrics, call);
			leaveForNextPass(deps, ids, call);
			return;
		}
		const { email } = read.value;
		const isOther = findOtherAddress(email, link.entryEmail) !== null;
		const isTold = isOther && link.isEntryAccountReady;
		if (!(await saveAddress(deps, link, fresh.access, email, isTold))) return;
		if (isTold) deps.onNoticeQueued();
		deps.logger.info({ ...ids, isOther }, "address of a link's account read");
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, "address of a link's account not read");
	}
}

function leaveForNextPass(deps: LinkAddressDeps, ids: LogIds, call: FailedCall): void {
	const failure = `${call.operation} ${call.failure}`;
	deps.logger.warn({ ...ids, failure }, "read of a link's address postponed");
}

// Keeps the address read, and tells the link's user in the same transaction. False for a link that
// ended or broke meanwhile, or that has another account since.
async function saveAddress(
	deps: LinkAddressDeps,
	{ linkId, tenantName, entryEmail }: LinkToCheck,
	{ teamsUserId }: LinkAccess,
	accountEmail: string,
	isTold: boolean
): Promise<boolean> {
	return deps.database.db.transaction(async (tx) => {
		const [saved] = await tx
			.update(links)
			.set({ accountEmail, toldEmail: isTold ? entryEmail : null })
			.where(and(eq(links.id, linkId), eq(links.teamsUserId, teamsUserId), isNull(links.brokenAt)))
			.returning({ roomId: links.roomId, matrixUserId: links.matrixUserId });
		if (saved === undefined) return false;
		if (isTold) {
			await enqueueHomeserverAction(tx, {
				kind: 'notice',
				roomId: saved.roomId,
				notice: { kind: 'linkHasOtherAddress', tenant: tenantName, accountEmail, entryEmail },
				audience: { kind: 'person', matrixUserId: saved.matrixUserId }
			});
		}
		return true;
	});
}

import {
	toAdapterFailure,
	toTokenFailure,
	type CallFailure
} from '../../product/graph/protocol.js';
import type { AdapterResult } from '../../product/port.js';

// How the notification service reads the token endpoint's refusal of an app-only token. Microsoft
// answers `unauthorized_client` when the app "isn't registered in Microsoft Entra ID or isn't added
// to the user's Microsoft Entra tenant" (Microsoft Entra authentication and authorization error
// codes, updated 2026-12-05, read 2026-12-26): the app has no presence in that tenant, which its
// installation there brings, so that the Teams app lacks the operation for that tenant's Teams
// users. A refused token says nothing of a Teams user: only a 404 to an activity notification reads
// as one Microsoft no longer knows, NOT_FOUND.
export function toAppTokenFailure(failure: CallFailure): AdapterResult<never> {
	if (failure.kind === 'answered' && failure.code === 'unauthorized_client') {
		return { ok: false, failure: 'UNSUPPORTED' };
	}
	const read = toTokenFailure(failure);
	return !read.ok && read.failure === 'NOT_FOUND' ? { ok: false, failure: 'REFUSED' } : read;
}

// How the notification service reads Graph's answer to an activity notification it did not take,
// which the simulator plays as Graph answers. Graph refused one with 403 before the Teams app was
// installed for its Teams user, "Missing role permissions on the request. API requires one of
// 'TeamsActivity.Send, TeamsActivity.Send.User'" (the tab prototype's run of 2026-12-15,
// docs/research/2026-12-15-teams-tab-prototype-run.md): the permission comes with the installation,
// which no later attempt brings, so that the Teams app lacks the operation for that Teams user. It
// answered alike to an object id no tenant holds, which reads the same (the run of 2026-12-18,
// docs/research/2026-12-18-chain-id-run.md). Any other answer reads as any call's.
export function toActivityNotificationFailure(failure: CallFailure): AdapterResult<never> {
	return failure.kind === 'answered' && failure.status === 403
		? { ok: false, failure: 'UNSUPPORTED' }
		: toAdapterFailure(failure);
}

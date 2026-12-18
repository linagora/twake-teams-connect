import { toAdapterFailure, type CallFailure } from '../../product/graph/protocol.js';
import type { AdapterResult } from '../../product/port.js';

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

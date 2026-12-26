import type {
	Account,
	GuestInvitation,
	InvitationResult,
	TenantSetupSession
} from '../../src/platform/connections/setup-microsoft.js';
import type { FailedResult } from '../../src/product/graph/protocol.js';
import type { AdapterResult } from '../../src/product/port.js';

// What the code under test answers once its session ended: the token is gone, and every call fails as
// one that needs a sign-in.
const REFUSED: FailedResult = { ok: false, failure: 'SIGN_IN_REQUIRED' };
const REFUSED_INVITATION: InvitationResult = {
	ok: false,
	failure: 'SIGN_IN_REQUIRED',
	setting: null
};

export interface CaseSessionHooks {
	// Waits for the directory to show what an earlier write did, before a call that reads.
	readonly settle: () => Promise<void>;
	// Told after each call that writes in the tenant, whether Microsoft took it or not.
	readonly noteWrite: () => void;
	// Told of each guest account that an invitation answered with, to delete it at the end of the run.
	readonly noteInvited: (invitation: GuestInvitation, account: Account) => void;
}

// A case's view of a session that the run keeps for the cases after it: its `end` ends it for the
// case alone, unless the session is the case's own, and the case's calls then fail as the code under
// test's do once a session ended. A call that writes in the tenant is followed by a moment that a
// call that reads waits for, since the directory is eventually consistent.
export function makeCaseSession(
	session: TenantSetupSession,
	endsIt: boolean,
	{ settle, noteWrite, noteInvited }: CaseSessionHooks
): TenantSetupSession {
	let ended = false;
	const read = async <T>(call: () => Promise<AdapterResult<T>>): Promise<AdapterResult<T>> => {
		if (ended) return REFUSED;
		await settle();
		return call();
	};
	const change = async <T>(call: () => Promise<AdapterResult<T>>): Promise<AdapterResult<T>> => {
		if (ended) return REFUSED;
		try {
			return await call();
		} finally {
			noteWrite();
		}
	};
	return {
		readOrganization: () => read(() => session.readOrganization()),
		findApplication: (appId) => read(() => session.findApplication(appId)),
		addApplication: (appId) => change(() => session.addApplication(appId)),
		grantToAllAccounts: (application, scopes) =>
			change(() => session.grantToAllAccounts(application, scopes)),
		readGrantedScopes: (application) => read(() => session.readGrantedScopes(application)),
		removeApplication: (application) => change(() => session.removeApplication(application)),
		findAccounts: (address) => read(() => session.findAccounts(address)),
		listAssignments: (application) => read(() => session.listAssignments(application)),
		inviteGuest: async (invitation) => {
			if (ended) return REFUSED_INVITATION;
			try {
				const invited = await session.inviteGuest(invitation);
				if (invited.ok) noteInvited(invitation, invited.value.account);
				return invited;
			} finally {
				noteWrite();
			}
		},
		assignAccount: (application, account) =>
			change(() => session.assignAccount(application, account)),
		removeAssignment: (application, assignment) =>
			change(() => session.removeAssignment(application, assignment)),
		deleteAccount: (account) => change(() => session.deleteAccount(account)),
		requireAssignment: (application) => change(() => session.requireAssignment(application)),
		end: () => {
			ended = true;
			if (endsIt) session.end();
		}
	};
}

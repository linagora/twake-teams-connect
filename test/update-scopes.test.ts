import { describe, expect, it } from 'vitest';

import {
	GRANT_SCOPE,
	INVITE_SCOPE,
	listSessionScopes,
	listUpdateScopes,
	SESSION_SCOPES
} from '../src/platform/connections/setup-microsoft.js';

describe('the permissions that an update session asks for', () => {
	it('asks for the ones every session needs, and the grant and the invitations only where its changes do', () => {
		expect(listUpdateScopes({ role: 'home', needsGrant: false, hasPeopleWaiting: true })).toEqual([
			...SESSION_SCOPES
		]);
		expect(listUpdateScopes({ role: 'home', needsGrant: true, hasPeopleWaiting: false })).toEqual([
			...SESSION_SCOPES,
			GRANT_SCOPE
		]);
		expect(
			listUpdateScopes({ role: 'partner', needsGrant: false, hasPeopleWaiting: false })
		).toEqual([...SESSION_SCOPES]);
		expect(
			listUpdateScopes({ role: 'partner', needsGrant: false, hasPeopleWaiting: true })
		).toEqual([...SESSION_SCOPES, INVITE_SCOPE]);
	});

	it("asks for what a connection's session does where the tenant needs both", () => {
		expect(listUpdateScopes({ role: 'partner', needsGrant: true, hasPeopleWaiting: true })).toEqual(
			listSessionScopes('partner')
		);
		expect(listUpdateScopes({ role: 'home', needsGrant: true, hasPeopleWaiting: true })).toEqual(
			listSessionScopes('home')
		);
	});
});

import { describe, expect, it } from 'vitest';

import {
	DELETE_SCOPE,
	GRANT_SCOPE,
	INVITE_SCOPE,
	listSessionScopes,
	listUpdateScopes,
	SESSION_SCOPES
} from '../src/platform/connections/setup-microsoft.js';

describe('the permissions that an update session asks for', () => {
	it('asks for the ones every session needs, and the grant and the invitations only where its changes do', () => {
		expect(
			listUpdateScopes({
				role: 'home',
				needsGrant: false,
				hasPeopleWaiting: true,
				deletesGuests: false,
				givesConsents: false
			})
		).toEqual([...SESSION_SCOPES]);
		expect(
			listUpdateScopes({
				role: 'home',
				needsGrant: true,
				hasPeopleWaiting: false,
				deletesGuests: false,
				givesConsents: false
			})
		).toEqual([...SESSION_SCOPES, GRANT_SCOPE]);
		expect(
			listUpdateScopes({
				role: 'partner',
				needsGrant: false,
				hasPeopleWaiting: false,
				deletesGuests: false,
				givesConsents: false
			})
		).toEqual([...SESSION_SCOPES]);
		expect(
			listUpdateScopes({
				role: 'partner',
				needsGrant: false,
				hasPeopleWaiting: true,
				deletesGuests: false,
				givesConsents: false
			})
		).toEqual([...SESSION_SCOPES, INVITE_SCOPE]);
	});

	it("asks for what a connection's session does where the tenant needs both", () => {
		expect(
			listUpdateScopes({
				role: 'partner',
				needsGrant: true,
				hasPeopleWaiting: true,
				deletesGuests: false,
				givesConsents: false
			})
		).toEqual(listSessionScopes('partner'));
		expect(
			listUpdateScopes({
				role: 'home',
				needsGrant: true,
				hasPeopleWaiting: true,
				deletesGuests: false,
				givesConsents: false
			})
		).toEqual(listSessionScopes('home'));
	});

	it('asks for the deletion of accounts only where the tenant admin ticked it, in a partner tenant, whose guest accounts the setup made', () => {
		expect(
			listUpdateScopes({
				role: 'partner',
				needsGrant: false,
				hasPeopleWaiting: false,
				deletesGuests: true,
				givesConsents: false
			})
		).toEqual([...SESSION_SCOPES, DELETE_SCOPE]);
		expect(
			listUpdateScopes({
				role: 'partner',
				needsGrant: true,
				hasPeopleWaiting: true,
				deletesGuests: true,
				givesConsents: false
			})
		).toEqual([...listSessionScopes('partner'), DELETE_SCOPE]);
		expect(
			listUpdateScopes({
				role: 'home',
				needsGrant: false,
				hasPeopleWaiting: false,
				deletesGuests: true,
				givesConsents: false
			})
		).toEqual([...SESSION_SCOPES]);
	});

	it('asks for the permission to grant where a box of the optional permissions was ticked, whatever the tenant had, in a home and a partner tenant, and for nothing else', () => {
		for (const role of ['home', 'partner'] as const) {
			expect(
				listUpdateScopes({
					role,
					needsGrant: false,
					hasPeopleWaiting: false,
					deletesGuests: false,
					givesConsents: true
				})
			).toEqual([...SESSION_SCOPES, GRANT_SCOPE]);
			// A tenant that needs the grant anyway asks once.
			expect(
				listUpdateScopes({
					role,
					needsGrant: true,
					hasPeopleWaiting: false,
					deletesGuests: false,
					givesConsents: true
				})
			).toEqual([...SESSION_SCOPES, GRANT_SCOPE]);
		}
	});
});

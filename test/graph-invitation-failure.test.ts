import { describe, expect, it } from 'vitest';

import {
	findInvitationSetting,
	toInvitationFailure,
	type CallFailure,
	type InvitationSetting
} from '../src/product/graph/protocol.js';

// What Microsoft's refusal of an invitation tells of the setting of the tenant that caused it. No
// Docker: the failures are built as the HTTP client builds them.

const answered = (
	status: number,
	blockedBy: InvitationSetting | null = null,
	retryAfterMs: number | null = null
): CallFailure => ({
	kind: 'answered',
	status,
	retryAfterMs,
	code: null,
	errorCodes: [],
	challenge: null,
	blockedBy,
	namesLicence: false
});

describe("the setting of a tenant that a refused invitation's message names", () => {
	it('reads the two refusals that Microsoft quotes, by their words, whatever the case', () => {
		expect(
			findInvitationSetting(
				"This invitation is blocked by cross-tenant access settings. Admins in both your organization and the invited user's organization must configure cross-tenant access settings to allow the invitation."
			)
		).toBe('cross-tenant access settings');
		expect(
			findInvitationSetting(
				"Invitations have been disabled for directory 'contoso.onmicrosoft.com'"
			)
		).toBe('guest invite settings');
		expect(findInvitationSetting('INVITATIONS HAVE BEEN DISABLED')).toBe('guest invite settings');
	});

	it('names none for any other message, the domain restrictions included, which no page quotes', () => {
		for (const message of [
			'',
			'Insufficient privileges to complete the operation.',
			'The domain of the invited user is blocked.',
			'Invalid object identifier.'
		]) {
			expect(findInvitationSetting(message), message).toBeNull();
		}
	});
});

describe("a refused invitation's failure", () => {
	it('names the setting that the message names, and a 403 that names none as the guest invite settings', () => {
		expect(toInvitationFailure(answered(403, 'cross-tenant access settings'))).toEqual({
			failure: 'REFUSED',
			setting: 'cross-tenant access settings'
		});
		expect(toInvitationFailure(answered(403))).toEqual({
			failure: 'REFUSED',
			setting: 'guest invite settings'
		});
	});

	it('names no setting for a refusal of another status, a failure of Microsoft’s, or no answer, and keeps the wait Microsoft asked for', () => {
		expect(toInvitationFailure(answered(400))).toEqual({ failure: 'REFUSED', setting: null });
		expect(toInvitationFailure(answered(503))).toEqual({ failure: 'TRANSIENT', setting: null });
		expect(toInvitationFailure({ kind: 'unanswered' })).toEqual({
			failure: 'TRANSIENT',
			setting: null
		});
		expect(toInvitationFailure(answered(429, null, 4_000))).toEqual({
			failure: 'RATE_LIMITED',
			retryAfterMs: 4_000,
			setting: null
		});
	});
});

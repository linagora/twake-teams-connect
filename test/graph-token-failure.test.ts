import { describe, expect, it } from 'vitest';

import {
	toApartAccessFailure,
	toRefreshFailure,
	toTokenFailure,
	type CallFailure
} from '../src/product/graph/protocol.js';

// What the token endpoint's error says of a refused refresh. No Docker: the failures are built as
// the HTTP client builds them.

const answered = (status: number, code: string | null): CallFailure => ({
	kind: 'answered',
	status,
	retryAfterMs: null,
	code,
	errorCodes: [],
	challenge: null,
	blockedBy: null,
	namesLicence: false
});

describe("a refusal of Microsoft's token endpoint", () => {
	it.each([
		['its credentials, wrong or expired', 401, 'invalid_client'],
		['the app itself, disabled or absent from the tenant', 400, 'unauthorized_client'],
		['the app itself, with the status of a client that failed', 401, 'unauthorized_client']
	])("of %s is no link's: it breaks none, and says nothing of a chat", (_what, status, code) => {
		const rejected = { ok: false, failure: 'CREDENTIALS_REJECTED' };

		expect(toTokenFailure(answered(status, code))).toEqual(rejected);
		expect(toRefreshFailure(answered(status, code))).toEqual(rejected);
		expect(toApartAccessFailure(answered(status, code))).toEqual(rejected);
	});

	it.each(['invalid_grant', 'interaction_required'])(
		"of the link's refresh token, %s, asks its user to sign in again",
		(code) => {
			expect(toRefreshFailure(answered(400, code))).toEqual({
				ok: false,
				failure: 'SIGN_IN_REQUIRED'
			});
		}
	);

	it('for any other reason stays a refusal', () => {
		expect(toRefreshFailure(answered(400, 'invalid_request'))).toMatchObject({
			ok: false,
			failure: 'REFUSED'
		});
		expect(toRefreshFailure(answered(401, null))).toEqual({ ok: false, failure: 'REFUSED' });
	});
});

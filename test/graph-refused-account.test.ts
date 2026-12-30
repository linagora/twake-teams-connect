import { describe, expect, it } from 'vitest';

import {
	isAboutLicence,
	toAdapterFailure,
	toChatCreationFailure,
	toGroupChatCreationFailure,
	toSendFailure,
	toSubscriptionCreationFailure,
	type CallFailure
} from '../src/product/graph/protocol.js';

// The answers of Graph's that may say that Teams refuses an account, on which the bridge asks for the
// account's chats (src/modules/link/breaking-adapter.ts). No Docker: the failures are built as the
// HTTP client builds them.

const answered = (status: number, namesLicence = false): CallFailure => ({
	kind: 'answered',
	status,
	retryAfterMs: null,
	code: null,
	errorCodes: [],
	challenge: null,
	blockedBy: null,
	namesLicence
});

const READINGS = {
	'a read': toAdapterFailure,
	'a send': toSendFailure,
	"a subscription's creation": toSubscriptionCreationFailure,
	"a 1:1's creation": toChatCreationFailure,
	"a group chat's creation": toGroupChatCreationFailure
};

describe('an answer that may refuse the account', () => {
	it.each(Object.entries(READINGS))('is a 402 or a 403 to %s, and no other', (_call, read) => {
		for (const status of [402, 403]) {
			expect(read(answered(status)), String(status)).toMatchObject({
				ok: false,
				isForbidden: true
			});
		}
		for (const status of [400, 401, 404, 409, 429, 500, 503]) {
			expect(read(answered(status)), String(status)).not.toHaveProperty('isForbidden');
		}
	});

	it('is a quota for a 403 at a subscription alone, and a chat that Teams will not open for a 403 alone', () => {
		expect(toSubscriptionCreationFailure(answered(403))).toMatchObject({
			failure: 'QUOTA_REACHED'
		});
		expect(toSubscriptionCreationFailure(answered(402))).toMatchObject({ failure: 'REFUSED' });
		expect(toChatCreationFailure(answered(403))).toMatchObject({ failure: 'UNSUPPORTED' });
		expect(toChatCreationFailure(answered(402))).toMatchObject({ failure: 'REFUSED' });
	});

	// Graph answered so, with the code ExtensionError, the subscription of an account whose Teams
	// licence had been taken back (run of T11, 2026-12-30).
	it.each(Object.entries(READINGS))('says to %s that its words name a licence', (_call, read) => {
		expect(read(answered(403, true))).toMatchObject({ isForbidden: true, namesLicence: true });
		expect(read(answered(403))).not.toHaveProperty('namesLicence');
	});

	it("is no quota at a subscription's creation when its words name a licence", () => {
		expect(toSubscriptionCreationFailure(answered(403, true))).toMatchObject({
			failure: 'REFUSED'
		});
	});
});

describe('the message of a refusal, of which the logs say only whether it names a licence', () => {
	it.each([
		['Failed to get license information for the user.', true],
		['The user is not LICENSED for the data being accessed.', true],
		['Insufficient privileges to complete the operation.', false],
		['', false]
	])('%j: %s', (message, expected) => {
		expect(isAboutLicence(message)).toBe(expected);
	});
});

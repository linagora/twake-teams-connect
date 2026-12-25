import { describe, expect, it } from 'vitest';

import { isInvitableAddress } from '../src/platform/connections/guest-address.js';

// The addresses that Microsoft accepts for a guest account to invite, and the ones that it refuses, which
// the session leaves by themselves rather than stop the invitations of everyone else.
describe('the addresses that Microsoft accepts for a guest account', () => {
	it('accepts a name with letters, digits, periods, hyphens and underscores inside it', () => {
		for (const address of [
			'ada@elsewhere.test',
			'ada.lovelace@elsewhere.test',
			'ada-lovelace@elsewhere.test',
			'_ada_lovelace_@elsewhere.test',
			'ada.b2@sub.elsewhere.test'
		]) {
			expect(isInvitableAddress(address), address).toBe(true);
		}
	});

	it('refuses each special character that the invitation resource lists as not permitted', () => {
		for (const character of '~!#$%^&*()+=[]{}\\/|;:"<>?,') {
			expect(isInvitableAddress(`ada${character}news@elsewhere.test`), character).toBe(false);
		}
	});

	it('refuses a name that begins or ends with a period or a hyphen, and a text that is no address', () => {
		for (const address of [
			'.ada@elsewhere.test',
			'ada.@elsewhere.test',
			'-ada@elsewhere.test',
			'ada-@elsewhere.test',
			'ada',
			'@elsewhere.test',
			'ada@'
		]) {
			expect(isInvitableAddress(address), address).toBe(false);
		}
	});
});

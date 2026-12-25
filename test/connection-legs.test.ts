import { describe, expect, it } from 'vitest';

import {
	makeLegCookieClearing,
	makeLegCookieHeader,
	makeLegCookieName,
	readLegKey
} from '../src/platform/connections/legs.js';

// The cookie that ties a leg of a connection to the browser that started it. The pages that set and
// read it are checked through the platform, where Microsoft's answers come from.

describe('the cookie of a connection leg', () => {
	const leg = { name: makeLegCookieName('state-of-a-leg'), value: 'a-key-of-the-legs-own' };

	it('is named after the leg’s state, without giving the state, so that two legs keep two cookies', () => {
		expect(makeLegCookieName('state-of-a-leg')).toBe(makeLegCookieName('state-of-a-leg'));
		expect(makeLegCookieName('state-of-a-leg')).not.toBe(makeLegCookieName('another-state'));
		expect(makeLegCookieName('state-of-a-leg')).toMatch(/^connect-[A-Za-z0-9_-]{16}$/);
		expect(makeLegCookieName('state-of-a-leg')).not.toContain('state-of-a-leg');
	});

	it('goes to the pages and callbacks of a connection, for the leg’s lifetime, out of a script’s reach, and marks itself secure where the public address is https', () => {
		const attributes = ['Max-Age=1800', 'Path=/connect', 'HttpOnly', 'SameSite=Lax'];

		expect(makeLegCookieHeader(leg, 'http://127.0.0.1:8080/')).toBe(
			[`${leg.name}=${leg.value}`, ...attributes].join('; ')
		);
		expect(makeLegCookieHeader(leg, 'https://platform.example/')).toBe(
			[`${leg.name}=${leg.value}`, ...attributes, 'Secure'].join('; ')
		);
	});

	it('is taken off by the same name and path, whatever the leg’s value was', () => {
		expect(makeLegCookieClearing('state-of-a-leg', 'https://platform.example')).toBe(
			[`${leg.name}=`, 'Max-Age=0', 'Path=/connect', 'HttpOnly', 'SameSite=Lax', 'Secure'].join(
				'; '
			)
		);
	});

	it('is read from a header that holds other cookies, by its whole name, and not read where the browser gives none or an empty one', () => {
		const header = `theme=dark; ${leg.name}=${leg.value}; x${leg.name}=other`;

		expect(readLegKey(header, 'state-of-a-leg')).toBe(leg.value);
		expect(readLegKey(`  ${leg.name} = ${leg.value}  `, 'state-of-a-leg')).toBe(leg.value);
		expect(readLegKey(header, 'another-state')).toBeNull();
		expect(readLegKey(`x${leg.name}=other`, 'state-of-a-leg')).toBeNull();
		expect(readLegKey(`${leg.name}=`, 'state-of-a-leg')).toBeNull();
		expect(readLegKey('theme', 'state-of-a-leg')).toBeNull();
		expect(readLegKey(undefined, 'state-of-a-leg')).toBeNull();
	});
});

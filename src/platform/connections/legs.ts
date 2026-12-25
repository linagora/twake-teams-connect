import { hashToken, makeRandomToken } from '../../infra/crypto.js';

// A leg of a connection, the stretch that Microsoft sends the browser back from, is tied to the
// browser that started it. Its state alone is no proof: a person who holds a connection URL can
// start a leg, take the address of Microsoft's page out of the redirect, and give that address to
// another tenant's admin, whose answer would then complete the leg with no sight of the platform's
// page that names the organization and what is made in the tenant. "Clients MUST prevent
// Cross-Site Request Forgery (CSRF)", with "one-time use CSRF tokens carried in the `state`
// parameter that are securely bound to the user agent" (RFC 9700, January 2025, section 2.1, read
// 2026-12-24), and Microsoft names the state's use as "preventing cross-site request forgery
// attacks" (Microsoft identity platform and OAuth 2.0 authorization code flow, updated 2026-12-05,
// read 2026-12-24). The binding is a cookie that holds a random value of the leg's own, whose hash
// the leg's row keeps.

// How long a tenant admin may take on one of Microsoft's pages before it sends the browser back:
// the leg's lifetime, and its cookie's.
export const LEG_LIFETIME_MS = 30 * 60 * 1000;

// How long the page that follows a session may be read, by the browser that started the session: its
// cookie, which is the leg's, lasts as long.
export const SETUP_PAGE_LIFETIME_MS = 60 * 60 * 1000;

// What the browser keeps for a leg.
export interface LegCookie {
	readonly name: string;
	readonly value: string;
}

// The callbacks are under it, as the pages that start a leg.
const COOKIE_PATH = '/connect';

export function makeLegKey(): string {
	return makeRandomToken();
}

// One cookie for each leg, named after its state, so that two connection URLs open in one browser
// keep their legs apart. Microsoft's answer carries the state, which tells the callback the name.
export function makeLegCookieName(state: string): string {
	return `connect-${hashToken(state).slice(0, 16)}`;
}

function serializeCookie(
	name: string,
	value: string,
	maxAgeSeconds: number,
	publicUrl: string
): string {
	return [
		`${name}=${value}`,
		`Max-Age=${maxAgeSeconds}`,
		`Path=${COOKIE_PATH}`,
		'HttpOnly',
		// The callbacks are top-level GET navigations from Microsoft, which a Lax cookie goes with.
		'SameSite=Lax',
		...(new URL(publicUrl).protocol === 'https:' ? ['Secure'] : [])
	].join('; ');
}

// The Set-Cookie header that ties a new leg to the browser that receives it, or, with a lifetime, that
// keeps a leg's cookie longer, for the page that follows the leg.
export function makeLegCookieHeader(
	leg: LegCookie,
	publicUrl: string,
	lifetimeMs: number = LEG_LIFETIME_MS
): string {
	return serializeCookie(leg.name, leg.value, lifetimeMs / 1000, publicUrl);
}

// The Set-Cookie header that takes a leg's cookie off the browser once the leg is answered.
export function makeLegCookieClearing(state: string, publicUrl: string): string {
	return serializeCookie(makeLegCookieName(state), '', 0, publicUrl);
}

// The value a browser gives back for the leg that a state names, or null where it gives none.
export function readLegKey(cookieHeader: string | undefined, state: string): string | null {
	return readCookie(cookieHeader, makeLegCookieName(state));
}

// The value of a cookie in a request's Cookie header, or null where there is none or it is empty.
export function readCookie(cookieHeader: string | undefined, name: string): string | null {
	if (cookieHeader === undefined) return null;
	for (const pair of cookieHeader.split(';')) {
		const separator = pair.indexOf('=');
		if (separator === -1 || pair.slice(0, separator).trim() !== name) continue;
		const value = pair.slice(separator + 1).trim();
		return value === '' ? null : value;
	}
	return null;
}

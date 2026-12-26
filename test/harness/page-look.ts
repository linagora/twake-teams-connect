import { createHash } from 'node:crypto';

// What a page of the bridge or of the platform holds so that a browser shows it at the width of its
// screen, a phone's included.
export const VIEWPORT_ELEMENT =
	'<meta name="viewport" content="width=device-width, initial-scale=1">';

// The one stylesheet that a page holds, as a browser reads it between its tags.
export function readStylesheet(html: string): string {
	const [stylesheet, ...others] = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)];
	if (stylesheet?.[1] === undefined || others.length > 0) {
		throw new Error(`Not one stylesheet in: ${html}`);
	}
	return stylesheet[1];
}

// The content security policy that a page with no form goes with: it names the stylesheet that the page
// holds by its hash, without which a browser drops it, and lets no script run, no file load, no form send
// and no page frame it.
export function makePagePolicy(html: string): string {
	const hash = createHash('sha256').update(readStylesheet(html)).digest('base64');
	return [
		"default-src 'none'",
		`style-src 'sha256-${hash}'`,
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors 'none'"
	].join('; ');
}

// A scripted browser for the sign-in: it follows redirects by hand and fills the simulator's
// sign-in form, so that each step's answer can be checked.

export interface Page {
	readonly status: number;
	readonly html: string;
	// Where the page redirects, if it does: by a `location` header, or by a refresh that names an address,
	// which a browser follows as it follows a redirect.
	readonly location: URL | null;
	readonly headers: Headers;
}

export interface Form {
	readonly action: URL;
	readonly fields: ReadonlyMap<string, string>;
}

// A form of the platform's pages that holds boxes: its hidden fields, which always go, and its boxes by
// name with the value they send once ticked, which go only when the person ticks them.
export interface BoxesForm {
	readonly action: URL;
	readonly hidden: ReadonlyMap<string, string>;
	readonly boxes: ReadonlyMap<string, string>;
}

export async function visit(
	url: string | URL,
	headers: Readonly<Record<string, string>> = {}
): Promise<Page> {
	const response = await fetch(url, { redirect: 'manual', headers });
	return readPage(url, response);
}

async function readPage(url: string | URL, response: Response): Promise<Page> {
	const location = response.headers.get('location');
	const html = await response.text();
	return {
		status: response.status,
		html,
		location: location === null ? readRefresh(html, url) : new URL(location, url),
		headers: response.headers
	};
}

// The address that a page sends the browser to by a refresh, `<meta http-equiv="refresh" content="0;url=…">`:
// a refresh that names none only reads the page again, as the page of a setup that runs does.
function readRefresh(html: string, pageUrl: string | URL): URL | null {
	const content = /<meta http-equiv="refresh" content="([^"]*)">/.exec(html)?.[1];
	const address =
		content === undefined ? undefined : /^\d+;url=(.+)$/.exec(unescapeHtml(content))?.[1];
	return address === undefined ? null : new URL(address, pageUrl);
}

export interface StoredCookie {
	readonly host: string;
	readonly name: string;
	readonly value: string;
	readonly path: string;
	readonly isSecure: boolean;
	readonly expiresAt: number | null;
}

// A person's browser, which keeps the cookies that the pages it visits set, and gives them back to
// the paths they name, as a browser does: a cookie belongs to the host that set it, whatever the
// port, goes with the requests under its path, only over https if it is secure, and goes when its
// time is up. Two of them are two browsers.
export class Browser {
	readonly #cookies = new Map<string, StoredCookie>();

	// Opens an address as a person does who types it, pastes it or follows it from a message: the request
	// says where it comes from with `sec-fetch-site: none`, as a browser does.
	visit(url: string | URL, headers: Readonly<Record<string, string>> = {}): Promise<Page> {
		return this.#navigate(url, { 'sec-fetch-site': 'none', ...headers });
	}

	// Submits a form of the page that the browser holds: the request comes from the same origin.
	submit(url: string | URL, headers: Readonly<Record<string, string>> = {}): Promise<Page> {
		return this.#navigate(url, { 'sec-fetch-site': 'same-origin', ...headers });
	}

	async #navigate(url: string | URL, headers: Readonly<Record<string, string>>): Promise<Page> {
		const target = new URL(url);
		const cookie = this.#makeCookieHeader(target);
		const response = await fetch(target, {
			redirect: 'manual',
			headers: { ...headers, ...(cookie === '' ? {} : { cookie }) }
		});
		this.#keep(target, response.headers.getSetCookie());
		return readPage(target, response);
	}

	// The cookies that a host holds, as the browser would show them.
	listCookies(host: string): readonly StoredCookie[] {
		return [...this.#cookies.values()].filter((cookie) => cookie.host === host);
	}

	#makeCookieHeader(target: URL): string {
		const now = Date.now();
		return [...this.#cookies.values()]
			.filter(
				(cookie) =>
					cookie.host === target.hostname &&
					(cookie.expiresAt === null || cookie.expiresAt > now) &&
					(!cookie.isSecure || target.protocol === 'https:') &&
					(target.pathname === cookie.path || target.pathname.startsWith(`${cookie.path}/`))
			)
			.map(({ name, value }) => `${name}=${value}`)
			.join('; ');
	}

	#keep(target: URL, setCookies: readonly string[]): void {
		for (const line of setCookies) {
			const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
			const separator = pair.indexOf('=');
			if (separator === -1) continue;
			const name = pair.slice(0, separator);
			const value = pair.slice(separator + 1);
			const attribute = (wanted: string): string | undefined =>
				attributes
					.find((part) => part.toLowerCase().startsWith(`${wanted.toLowerCase()}=`))
					?.slice(wanted.length + 1);
			const path = attribute('path') ?? '/';
			const maxAge = attribute('max-age');
			const cookie: StoredCookie = {
				host: target.hostname,
				name,
				value,
				path,
				isSecure: attributes.some((part) => part.toLowerCase() === 'secure'),
				expiresAt: maxAge === undefined ? null : Date.now() + Number(maxAge) * 1000
			};
			const key = `${cookie.host}|${cookie.path}|${cookie.name}`;
			if (cookie.expiresAt !== null && cookie.expiresAt <= Date.now()) this.#cookies.delete(key);
			else this.#cookies.set(key, cookie);
		}
	}
}

export async function followRedirect(url: string | URL): Promise<URL> {
	const page = await visit(url);
	if (page.location === null) throw new Error(`No redirect, but ${page.status}: ${page.html}`);
	return page.location;
}

// The page's form, as the simulator writes it: one input per line, its value escaped.
export function readForm(html: string, pageUrl: URL): Form {
	const action = /<form method="get" action="([^"]+)">/.exec(html)?.[1];
	if (action === undefined) throw new Error(`No form in: ${html}`);
	const fields = new Map(
		[...html.matchAll(/<input type="[^"]+" name="([^"]+)" value="([^"]*)">/g)].map(
			([, name = '', value = '']) => [name, unescapeHtml(value)]
		)
	);
	return { action: new URL(unescapeHtml(action), pageUrl), fields };
}

// The form of a page that has boxes, as the platform writes it: one input per line, its value escaped.
export function readBoxesForm(html: string, pageUrl: URL): BoxesForm {
	const form = /<form method="get" action="([^"]+)">([\s\S]*?)<\/form>/.exec(html);
	if (form === null) throw new Error(`No form in: ${html}`);
	const hidden = new Map<string, string>();
	const boxes = new Map<string, string>();
	for (const [, type = '', name = '', value = ''] of (form[2] ?? '').matchAll(
		/<input type="([^"]+)" name="([^"]+)" value="([^"]*)"/g
	)) {
		(type === 'checkbox' ? boxes : hidden).set(name, unescapeHtml(value));
	}
	return { action: new URL(unescapeHtml(form[1] ?? ''), pageUrl), hidden, boxes };
}

// Where submitting a form of boxes sends the browser, once the person ticked the boxes named: the hidden
// fields go always, and a box goes only if it is ticked.
export function makeBoxesSubmissionUrl(form: BoxesForm, ticked: readonly string[] = []): URL {
	const url = new URL(form.action);
	const fields = new Map(form.hidden);
	for (const name of ticked) {
		const value = form.boxes.get(name);
		if (value === undefined) throw new Error(`No box named ${name}`);
		fields.set(name, value);
	}
	url.search = new URLSearchParams([...fields]).toString();
	return url;
}

// Where submitting the form sends the browser: a form with the GET method puts its fields in the
// query of its action.
export function makeSubmissionUrl(form: Form, changes: Readonly<Record<string, string>> = {}): URL {
	const url = new URL(form.action);
	const fields = new Map([...form.fields, ...Object.entries(changes)]);
	url.search = new URLSearchParams([...fields]).toString();
	return url;
}

function unescapeHtml(text: string): string {
	return text
		.replaceAll('&quot;', '"')
		.replaceAll('&#39;', "'")
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>')
		.replaceAll('&amp;', '&');
}

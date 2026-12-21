// A scripted browser for the sign-in: it follows redirects by hand and fills the simulator's
// sign-in form, so that each step's answer can be checked.

export interface Page {
	readonly status: number;
	readonly html: string;
	// Where the page redirects, if it does.
	readonly location: URL | null;
	readonly headers: Headers;
}

export interface Form {
	readonly action: URL;
	readonly fields: ReadonlyMap<string, string>;
}

export async function visit(
	url: string | URL,
	headers: Readonly<Record<string, string>> = {}
): Promise<Page> {
	const response = await fetch(url, { redirect: 'manual', headers });
	const location = response.headers.get('location');
	return {
		status: response.status,
		html: await response.text(),
		location: location === null ? null : new URL(location, url),
		headers: response.headers
	};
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

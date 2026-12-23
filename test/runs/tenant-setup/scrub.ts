const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const GUID_ONLY = new RegExp(`^${GUID.source}$`, 'i');
const MAX_TEXT_LENGTH = 300;
// The longest note the agent may write of a page, which the results file keeps whole.
export const MAX_NOTE_LENGTH = 500;
const ADDRESS = /[^\s<>()'"]+@[^\s<>()'"]+/g;
// A segment of a path of Graph: a word or an id, with a key between brackets that is an id too.
const LOCATION = new RegExp(
	`^(?:/(?:[A-Za-z][A-Za-z0-9_.]*|${GUID.source})(?:\\('${GUID.source}'\\))?)+$`,
	'i'
);

export function isGuid(value: unknown): value is string {
	return typeof value === 'string' && GUID_ONLY.test(value);
}

// A path of Graph, as the agent wrote it in a command, with what may name a person taken out: the
// ids stay, and the quoted names and the addresses go.
export function scrubPath(path: string): string {
	return path
		.replace(/'([^']*)'/g, (quoted, inner: string) => (isGuid(inner) ? quoted : "'<hidden>'"))
		.replace(ADDRESS, '<address>')
		.slice(0, MAX_TEXT_LENGTH);
}

// A text the agent writes of what it saw, which keeps its words and loses any address.
export function maskAddresses(text: string, maxLength = MAX_TEXT_LENGTH): string {
	return text.replace(ADDRESS, '<address>').trim().slice(0, maxLength);
}

// The ids a refusal's description holds of the request, which the sign-in pages give in place of a
// header: Microsoft support finds a request by them. The description itself is never kept.
export function readRequestIds(text: string): {
	traceId: string | null;
	correlationId: string | null;
} {
	const read = (label: string): string | null => {
		const found = new RegExp(`${label}:\\s*(${GUID.source})`, 'i').exec(text)?.[1];
		return found === undefined ? null : found.toLowerCase();
	};
	return { traceId: read('Trace ID'), correlationId: read('Correlation ID') };
}

// The numbers of the AADSTS codes in a description, which Microsoft's errors are known by.
export function readErrorNumbers(text: string): number[] {
	return [...text.matchAll(/AADSTS(\d+)/g)].map((match) => Number(match[1]));
}

// A Location the run may keep: the path of what a creation made or of the operation an accepted
// call follows, such as `/teams('{id}')/operations('{id}')`, whose names are words and whose keys
// are ids. A key that is not one may be an address (`/users('…')`), and a chat's or a message's id
// looks like one: any other shape, and any address with a host or a query, is withheld.
export function keepLocation(location: string | null): string | null {
	if (location === null) return null;
	return LOCATION.test(location) ? location : '<withheld>';
}

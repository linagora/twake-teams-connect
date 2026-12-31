// The most bytes a text takes in an event of a room, as JSON writes it. A homeserver refuses an event
// of more than 65,536 bytes, its own fields and signatures included (Client-Server API v1.19, "Size
// limits", read 2026-12-31): the rest is for them, and for the text an edit repeats (gateway.ts).
export const MAX_EVENT_TEXT_BYTES = 58_000;

const CUT_MARK = ' […]';

export interface EventText {
	readonly text: string;
	readonly isCut: boolean;
}

// The text as an event holds it: whole, or its beginning with a mark where it is cut, between two
// characters.
export function fitEventText(text: string, maxBytes = MAX_EVENT_TEXT_BYTES): EventText {
	if (measureBytes(text) <= maxBytes) return { text, isCut: false };
	let left = maxBytes - measureBytes(CUT_MARK);
	let end = 0;
	for (const char of text) {
		left -= measureBytes(char);
		if (left < 0) break;
		end += char.length;
	}
	return { text: `${text.slice(0, end)}${CUT_MARK}`, isCut: true };
}

// Whether the text of an event is the beginning of a longer one, as its mark tells.
export function isCutText(text: string): boolean {
	return text.endsWith(CUT_MARK);
}

// The bytes the text takes between its quotes in the event's JSON, where a line break, a quote or a
// control character takes more than in the text.
function measureBytes(text: string): number {
	return Buffer.byteLength(JSON.stringify(text)) - 2;
}

// How many chats the memory holds at most. An entry is a Matrix user id, a chat id and a link id,
// some 300 bytes (an estimate, not a measure), so that a full memory takes about 3 MB; only a user
// with several links has entries, and the ones that go first are the chats nobody wrote in for the
// longest time, where a call that Teams refuses costs the least.
const REMEMBERED_CHATS = 10_000;

// The link that last reached each chat for each user who holds several links, in this process and
// nowhere else: a restart costs the call that Teams refuses once for each user and chat. It orders
// the search for the link a message goes through and proves nothing, since the chat's members are
// read through the link the search tries, whatever the memory holds (chat-link.ts). It holds a fixed
// number of chats, and gives the place of the one used longest ago to the one that comes after.
export class ChatLinkMemory {
	readonly #capacity: number;
	// A Map keeps its keys in the order they came in: a chat that is used goes to the end, so that the
	// first is the one used longest ago.
	readonly #linkIds = new Map<string, string>();

	constructor(capacity: number = REMEMBERED_CHATS) {
		this.#capacity = capacity;
	}

	// The link that last reached the chat for the user, if the memory holds one. It counts as a use.
	find(matrixUserId: string, teamsChatId: string): string | null {
		const key = makeKey(matrixUserId, teamsChatId);
		const linkId = this.#linkIds.get(key);
		if (linkId === undefined) return null;
		this.#linkIds.delete(key);
		this.#linkIds.set(key, linkId);
		return linkId;
	}

	// The link reached the chat for the user, whichever link the memory held before. It counts as a
	// use.
	remember(matrixUserId: string, teamsChatId: string, linkId: string): void {
		const key = makeKey(matrixUserId, teamsChatId);
		this.#linkIds.delete(key);
		this.#linkIds.set(key, linkId);
		if (this.#linkIds.size <= this.#capacity) return;
		const [usedLongestAgo] = this.#linkIds.keys();
		if (usedLongestAgo !== undefined) this.#linkIds.delete(usedLongestAgo);
	}

	forget(matrixUserId: string, teamsChatId: string): void {
		this.#linkIds.delete(makeKey(matrixUserId, teamsChatId));
	}
}

// A Matrix user id and a Teams chat id hold no space.
function makeKey(matrixUserId: string, teamsChatId: string): string {
	return `${matrixUserId} ${teamsChatId}`;
}

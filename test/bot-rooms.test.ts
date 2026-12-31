import { describe, expect, it } from 'vitest';

import { BridgeBotRooms } from '../src/modules/bridging/bot-rooms.js';
import type { HomeserverCallResult } from '../src/homeserver/gateway.js';

// What a message does with the members its chat lists: the room follows them when they are not
// what the room was made to hold, so that a user the chat no longer lists leaves it as one the chat
// gained joins, and a listing that matches what the last follow left does not follow again, whoever
// could not be brought in or taken out then.
const OK: HomeserverCallResult = { ok: true };

function makeRooms(): BridgeBotRooms {
	return new BridgeBotRooms({
		inviteBot: () => Promise.resolve(OK),
		joinRoom: () => Promise.resolve(OK)
	});
}

describe('the members that a portal room was made to hold', () => {
	it('are none for a room this process has not followed yet', () => {
		expect(makeRooms().holdsExactly('!room:test', ['@a:test'])).toBe(false);
	});

	it('are the users remembered, in any order, and no others', () => {
		const rooms = makeRooms();
		rooms.rememberMembers('!room:test', ['@a:test', '@b:test', '@ghost:test']);

		expect(rooms.holdsExactly('!room:test', ['@ghost:test', '@a:test', '@b:test'])).toBe(true);
		expect(rooms.holdsExactly('!other:test', ['@ghost:test', '@a:test', '@b:test'])).toBe(false);
	});

	it('are not what a listing says when it lacks a user the room holds, as after a removal Teams has not told yet', () => {
		const rooms = makeRooms();
		rooms.rememberMembers('!room:test', ['@a:test', '@b:test', '@ghost:test']);

		expect(rooms.holdsExactly('!room:test', ['@a:test', '@ghost:test'])).toBe(false);
	});

	it('are not what a listing says when it names a user the room does not hold, as after an addition', () => {
		const rooms = makeRooms();
		rooms.rememberMembers('!room:test', ['@a:test', '@ghost:test']);

		expect(rooms.holdsExactly('!room:test', ['@a:test', '@b:test', '@ghost:test'])).toBe(false);
	});

	it('are what the next identical listing says once they are remembered, so that no follow is made twice', () => {
		const rooms = makeRooms();
		const listing = ['@a:test', '@ghost:test'];
		rooms.rememberMembers('!room:test', ['@a:test', '@b:test', '@ghost:test']);

		expect(rooms.holdsExactly('!room:test', listing)).toBe(false);
		rooms.rememberMembers('!room:test', listing);

		expect(rooms.holdsExactly('!room:test', listing)).toBe(true);
	});

	it('count a user a listing names twice once', () => {
		const rooms = makeRooms();
		rooms.rememberMembers('!room:test', ['@a:test', '@ghost:test']);

		expect(rooms.holdsExactly('!room:test', ['@a:test', '@a:test', '@ghost:test'])).toBe(true);
	});
});

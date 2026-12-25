import { describe, expect, it } from 'vitest';

import { ChatLinkMemory } from '../src/modules/bridging/chat-link-memory.js';

const ABEL = '@abel:chat.example.org';
const BELA = '@bela:chat.example.org';

// What the bridge remembers of the link that last reached each chat for each user: its bound, which
// the bridge's tests cannot fill, and the place of each user and chat.
describe('the memory of the link that last reached a chat', () => {
	it('holds a link for a user and a chat, and none for another user or another chat', () => {
		const memory = new ChatLinkMemory();

		memory.remember(ABEL, 'chat-1', 'link-1');

		expect(memory.find(ABEL, 'chat-1')).toBe('link-1');
		expect(memory.find(BELA, 'chat-1')).toBeNull();
		expect(memory.find(ABEL, 'chat-2')).toBeNull();
	});

	it('gives the place of a chat to the link that is remembered after, and none once it is forgotten', () => {
		const memory = new ChatLinkMemory();
		memory.remember(ABEL, 'chat-1', 'link-1');

		memory.remember(ABEL, 'chat-1', 'link-2');
		expect(memory.find(ABEL, 'chat-1')).toBe('link-2');
		memory.forget(ABEL, 'chat-1');

		expect(memory.find(ABEL, 'chat-1')).toBeNull();
	});

	it('drops the chat used longest ago when it holds more than its bound, a find and a remember being uses', () => {
		const memory = new ChatLinkMemory(3);
		memory.remember(ABEL, 'chat-1', 'link-1');
		memory.remember(ABEL, 'chat-2', 'link-2');
		memory.remember(ABEL, 'chat-3', 'link-3');

		// The first chat is used again, by a find, the second by a remember: the third is the oldest.
		expect(memory.find(ABEL, 'chat-1')).toBe('link-1');
		memory.remember(ABEL, 'chat-2', 'link-2');
		memory.remember(ABEL, 'chat-4', 'link-4');

		expect(memory.find(ABEL, 'chat-3')).toBeNull();
		expect(memory.find(ABEL, 'chat-1')).toBe('link-1');
		expect(memory.find(ABEL, 'chat-2')).toBe('link-2');
		expect(memory.find(ABEL, 'chat-4')).toBe('link-4');
	});

	it('keeps to its bound however many chats come', () => {
		const memory = new ChatLinkMemory(5);

		for (let chat = 1; chat <= 50; chat += 1) memory.remember(ABEL, `chat-${chat}`, 'link-1');

		const kept = Array.from({ length: 50 }, (_, index) => `chat-${index + 1}`).filter(
			(chatId) => memory.find(ABEL, chatId) !== null
		);
		expect(kept).toEqual(['chat-46', 'chat-47', 'chat-48', 'chat-49', 'chat-50']);
	});
});

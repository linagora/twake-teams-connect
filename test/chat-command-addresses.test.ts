import { describe, expect, it } from 'vitest';

import { MAX_CHAT_ADDRESSES, parseChatAddresses } from '../src/modules/chat-request/command.js';

function makeAddresses(count: number): string[] {
	return Array.from({ length: count }, (_, index) => `person${String(index)}@partner.example`);
}

describe('the addresses of a chat command', () => {
	it('are each named once, in the order typed, with the spelling of their first occurrence', () => {
		expect(
			parseChatAddresses('  Ana@partner.example\tbob@partner.example\nana@PARTNER.example ')
		).toEqual(['Ana@partner.example', 'bob@partner.example']);
	});

	it('number as many as the command takes at most', () => {
		const addresses = makeAddresses(MAX_CHAT_ADDRESSES);

		expect(parseChatAddresses(addresses.join(' '))).toEqual(addresses);
	});

	it('give none past that number, which usage tells about', () => {
		expect(parseChatAddresses(makeAddresses(MAX_CHAT_ADDRESSES + 1).join(' '))).toBeNull();
	});

	it('are counted as typed: an address typed again takes a place', () => {
		const address = 'ana@partner.example';

		expect(
			parseChatAddresses(
				Array(MAX_CHAT_ADDRESSES + 1)
					.fill(address)
					.join(' ')
			)
		).toBeNull();
	});

	it('give none for a message of many addresses of any size Matrix lets through', () => {
		const words = Array(10_000).fill('ana@partner.example').join(' ');

		expect(parseChatAddresses(words)).toBeNull();
	});

	it.each([
		['no address', ''],
		['blanks only', ' \t\n '],
		['a word that is no address', 'not-an-address'],
		['a word that is no address among addresses', 'ana@partner.example not-an-address']
	])('give none for %s', (_, argument) => {
		expect(parseChatAddresses(argument)).toBeNull();
	});
});

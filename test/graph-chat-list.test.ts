import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeGraphAdapter } from '../src/product/graph/adapter.js';

// The chats that the Graph adapter lists for a link. No Docker: the simulator's adapter never reaches
// the Graph client, so this runs the Graph adapter as it runs against Graph, with the answer of its
// fetch made here.

const ACCESS = { tenantId: 'tenant', teamsUserId: 'user', accessToken: 'access-token' };

describe("the list of a link's chats", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('gives a chat without a last message at no date, with those active since the date', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() =>
				Promise.resolve(
					Response.json({
						value: [
							{ id: 'active', lastMessagePreview: { createdDateTime: '2026-12-20T10:00:00Z' } },
							{ id: 'quiet', lastMessagePreview: { createdDateTime: '2026-12-01T10:00:00Z' } },
							{ id: 'emptied', lastMessagePreview: null }
						]
					})
				)
			)
		);
		const adapter = makeGraphAdapter({
			client: { clientId: 'app', clientSecret: 'client-secret' },
			logger: pino({ level: 'silent' }),
			graphUrl: 'https://graph.test/v1.0'
		});

		expect(await adapter.listChatsSince(ACCESS, new Date('2026-12-15T00:00:00Z'))).toEqual({
			ok: true,
			value: [
				{ chatId: 'active', lastMessageAt: new Date('2026-12-20T10:00:00Z') },
				{ chatId: 'emptied', lastMessageAt: null }
			]
		});
	});
});

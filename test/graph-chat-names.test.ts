import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeGraphAdapter } from '../src/product/graph/adapter.js';
import type { AdapterResult, ChatMembers } from '../src/product/port.js';

// The names that the Graph adapter gives of a chat and of its members, from the answers Graph gives
// for them. No Docker: the simulator's adapter never reaches the Graph client, so this runs the Graph
// adapter as it runs against Graph, with the answers of its fetch made here.

const GRAPH_URL = 'https://graph.test/v1.0';
const ACCESS = { tenantId: 'tenant', teamsUserId: 'user', accessToken: 'access-token' };

function listMembersOf(
	topic: string | null,
	displayName: string | null
): Promise<AdapterResult<ChatMembers>> {
	const member = { id: 'membership', userId: 'grace', tenantId: 'tenant', displayName };
	vi.stubGlobal(
		'fetch',
		vi.fn((input: string | URL | Request) =>
			Promise.resolve(
				Response.json(
					String(input).endsWith('/members')
						? { value: [member] }
						: { id: 'chat', chatType: 'group', topic }
				)
			)
		)
	);
	const adapter = makeGraphAdapter({
		client: { clientId: 'app', clientSecret: 'client-secret' },
		logger: pino({ level: 'silent' }),
		graphUrl: GRAPH_URL
	});
	return adapter.listMembers(ACCESS, 'chat');
}

describe('the names of a chat and of its members', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it.each([
		['on two lines', 'Le projet\r\nde mars', 'Le projet de mars'],
		['with characters that reorder what is shown', 'Projet \u202Eedraf\u2069', 'Projet edraf'],
		['with characters that show nothing', '\u200BProjet\uFEFF', 'Projet'],
		[
			'already one line of what shows',
			'Réunion « équipe » 👩\u200D💻',
			'Réunion « équipe » 👩\u200D💻'
		]
	])('come %s as one line of what they say', async (_description, written, shown) => {
		const listed = await listMembersOf(written, written);

		expect(listed).toMatchObject({
			ok: true,
			value: { topic: shown, members: [{ displayName: shown }] }
		});
	});

	it('count as none when they show nothing', async () => {
		expect(await listMembersOf(' \u200B\n', '\u202E')).toMatchObject({
			ok: true,
			value: { topic: null, members: [{ displayName: '' }] }
		});
	});
});

import { execFile } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { hideIssuedTokens, joinBotChat } from './harness/linking.js';
import { PNG } from './harness/media.js';
import { joinPortalRoom, startChat, waitForContents } from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';

const SCRIPT = fileURLToPath(new URL('../scripts/delete-copied-rooms.sh', import.meta.url));
// The one of dev/synapse/homeserver.yaml.
const REGISTRATION_SHARED_SECRET = 'development-only-registration-secret';
const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');

describe('the deletion of what a bridge copied, at the end of a contract', () => {
	const stack = useStack({ internalUsers: ['ada', 'ben'] });

	it('takes the portal rooms with their media and the names of the ghosts off the homeserver, and leaves the rest', async () => {
		// The bridge bot opens a chat with an internal user who has none with it, as it starts.
		const ben = await stack().registerInternalUser('ben');
		await stack().stopBridge();
		await stack().startBridgeAgain();
		const botRoomId = await joinBotChat(stack(), ben);
		const { guest, teamsUser, chat } = await startChat(stack(), 'ada', 'Rosa');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Bonjour</p>',
			[{ contentType: 'image/png', bytes: PNG }],
			[{ name: 'note.pdf', contentType: 'application/pdf', bytes: PDF }]
		);
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 3);
		const media = contents.flatMap(({ content }) =>
			typeof content['url'] === 'string' ? [content['url']] : []
		);
		const admin = await registerServerAdmin(stack());
		const ghostPath = `/_synapse/admin/v2/users/${encodeURIComponent(room.ghostUserId)}`;
		await admin.call('PUT', ghostPath, { displayname: 'Rosa' });
		await hideIssuedTokens(stack());
		await stack().stopBridge();

		await expect(runScript(stack(), 'not-a-token', 'delete')).rejects.toThrow('error: 401');
		const counted = await runScript(stack(), admin.accessToken);
		const keptMedia = await Promise.all(media.map((uri) => guest.user.matrix.downloadMedia(uri)));
		// As a run that stopped halfway leaves it.
		await admin.call('DELETE', `/_synapse/admin/v1/media/${media[0]?.replace('mxc://', '') ?? ''}`);
		const deleted = await runScript(stack(), admin.accessToken, 'delete');
		const again = await runScript(stack(), admin.accessToken, 'delete');
		const ghost = await admin.call('GET', ghostPath);
		const rooms = await admin.call('GET', '/_synapse/admin/v1/rooms');

		expect(media).toHaveLength(2);
		expect(keptMedia).toHaveLength(2);
		expect(counted).toBe('1 portal rooms, 1 ghosts\n');
		expect(deleted).toContain(`room deleted: ${room.roomId}\n`);
		expect(deleted).toContain('1 rooms deleted, the names and photos of 1 ghosts erased\n');
		expect(again).toContain('0 portal rooms, 1 ghosts\n');
		for (const uri of media) {
			await expect(guest.user.matrix.downloadMedia(uri)).rejects.toThrow();
		}
		expect(z.object({ displayname: z.string().nullable() }).parse(ghost).displayname).toBeNull();
		// The direct chats with the bridge bot show no Teams chat, whoever opened them.
		const left = z.object({ rooms: z.array(z.object({ room_id: z.string() })) }).parse(rooms);
		expect(new Set(left.rooms.map((left) => left.room_id))).toEqual(
			new Set([guest.roomId, botRoomId])
		);
	});
});

interface ServerAdmin {
	readonly accessToken: string;
	call(method: string, path: string, body?: object): Promise<unknown>;
}

// Synapse registers a server admin for whoever holds its shared secret (Shared-Secret Registration,
// read 2026-12-30).
async function registerServerAdmin(running: Stack): Promise<ServerAdmin> {
	const path = '/_synapse/admin/v1/register';
	const request = async (
		method: string,
		requestPath: string,
		body: object | null,
		accessToken: string | null
	): Promise<unknown> => {
		const response = await fetch(new URL(requestPath, running.homeserverUrl), {
			method,
			headers: {
				'content-type': 'application/json',
				...(accessToken === null ? {} : { authorization: `Bearer ${accessToken}` })
			},
			body: body === null ? null : JSON.stringify(body)
		});
		if (!response.ok) throw new Error(`${method} ${requestPath} answered ${response.status}`);
		return response.json();
	};
	const { nonce } = z.object({ nonce: z.string() }).parse(await request('GET', path, null, null));
	const [username, password] = ['server-admin', running.logGuard.makeCanary()];
	const mac = createHmac('sha1', REGISTRATION_SHARED_SECRET)
		.update([nonce, username, password, 'admin'].join('\0'))
		.digest('hex');
	const registered = z
		.object({ access_token: z.string() })
		.parse(await request('POST', path, { nonce, username, password, admin: true, mac }, null));
	return {
		accessToken: registered.access_token,
		call: (method, requestPath, body) =>
			request(method, requestPath, body ?? null, registered.access_token)
	};
}

async function runScript(
	running: Stack,
	accessToken: string,
	...action: readonly string[]
): Promise<string> {
	const { stdout } = await promisify(execFile)(SCRIPT, [running.homeserverUrl, ...action], {
		env: { ...process.env, SYNAPSE_ADMIN_TOKEN: accessToken }
	});
	return stdout;
}

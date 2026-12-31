import { execFile } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { hideIssuedTokens, joinBotChat } from './harness/linking.js';
import { PNG } from './harness/media.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForRedacted,
	waitForTeamsCopy
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';

const SCRIPT = fileURLToPath(new URL('../scripts/copied-rooms.sh', import.meta.url));
// The one of dev/synapse/homeserver.yaml.
const REGISTRATION_SHARED_SECRET = 'development-only-registration-secret';
const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');

describe('what a bridge copied, at the end of a contract', () => {
	const stack = useStack({ internalUsers: ['ada', 'ben'] });

	it('is handed back, then taken off the homeserver with the names of the ghosts, and the rest stays', async () => {
		// The bridge bot opens a chat with an internal user who has none with it, as it starts.
		const ben = await stack().registerInternalUser('ben');
		await stack().stopBridge();
		await stack().startBridgeAgain();
		const botRoomId = await joinBotChat(stack(), ben);
		const { guest, teamsUser, chat } = await startChat(stack(), 'ada', 'Rosa');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const { messageId } = await stack().simulator.postMessage(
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
		const mistake = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Erreur</p>');
		await waitForContents(guest, room, 4);
		await stack().simulator.editMessage(chat.id, messageId, '<p>Bonjour &lt;Ada&gt;</p>');
		await waitForContents(guest, room, 5);
		await stack().simulator.deleteMessage(chat.id, mistake.messageId);
		await waitForRedacted(guest, room, 1);
		const answerId = await guest.user.matrix.sendText(room.roomId, 'À demain');
		await waitForTeamsCopy(stack(), chat.id, guest, answerId);
		const admin = await registerServerAdmin(stack());
		const ghostPath = `/_synapse/admin/v2/users/${encodeURIComponent(room.ghostUserId)}`;
		await admin.call('PUT', ghostPath, { displayname: 'Rosa' });
		await hideIssuedTokens(stack());
		await stack().stopBridge();

		await expect(runScript(stack(), 'not-a-token', 'delete')).rejects.toThrow('error: 401');
		const counted = await runScript(stack(), admin.accessToken);
		const folder = join(await mkdtemp(join(tmpdir(), 'end-of-contract-')), 'export');
		const exported = await runScript(stack(), admin.accessToken, 'export', folder);
		const copy = await readExport(folder);
		await expect(runScript(stack(), admin.accessToken, 'export', folder)).rejects.toThrow(
			'File exists'
		);
		const keptMedia = await Promise.all(media.map((uri) => guest.user.matrix.downloadMedia(uri)));
		// As a run that stopped halfway leaves it.
		await admin.call('DELETE', `/_synapse/admin/v1/media/${media[0]?.replace('mxc://', '') ?? ''}`);
		const incomplete = await runScript(stack(), admin.accessToken, 'export', `${folder}-again`);
		const deleted = await runScript(stack(), admin.accessToken, 'delete');
		const again = await runScript(stack(), admin.accessToken, 'delete');
		const ghost = await admin.call('GET', ghostPath);
		const rooms = await admin.call('GET', '/_synapse/admin/v1/rooms');

		expect(media).toHaveLength(2);
		expect(keptMedia).toHaveLength(2);
		expect(counted).toBe('1 portal rooms, 1 ghosts\n');
		expect(exported).toContain(`1 rooms exported into ${folder}\n`);
		expect(exported).not.toContain('file missing');
		expect(copy.messages.filter(({ sender }) => sender !== stack().botUserId)).toEqual([
			{ sender: room.ghostUserId, text: 'Bonjour <Ada>', edited: true, file: null },
			{ sender: room.ghostUserId, text: null, edited: false, file: ['image-1.png', PNG] },
			{ sender: room.ghostUserId, text: null, edited: false, file: ['note.pdf', PDF] },
			{ sender: guest.user.matrix.userId, text: 'À demain', edited: false, file: null }
		]);
		expect(copy.page).toContain('<p>Bonjour &lt;Ada&gt;</p>');
		expect(copy.page).toContain('>note.pdf</a>');
		expect(copy.page).not.toContain('Erreur');
		expect(copy.index).toContain(`<a href="${copy.roomFolder}/messages.html">`);
		// What people wrote to one another is for the account that runs the script alone.
		expect((await stat(folder)).mode & 0o077).toBe(0);
		expect(incomplete).toContain('file missing on the homeserver: ');
		expect(incomplete).toContain('1 rooms exported into ');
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

describe('what the script takes of a homeserver that other servers name rooms and accounts on', () => {
	it('leaves alone the rooms and the accounts of another server, whatever they are called', async () => {
		const stub = await startStubHomeserver(
			[
				{ id: '!portal:own.test', creator: '@teams_rosa:own.test', bridged: false },
				{ id: '!chat:own.test', creator: '@teamsbot:own.test', bridged: true },
				{ id: '!botchat:own.test', creator: '@teamsbot:own.test', bridged: false },
				{ id: '!../../abroad:evil.test', creator: '@teams_x:evil.test', bridged: false },
				{ id: '!..:evil.test', creator: '@teamsbot:evil.test', bridged: true },
				{ id: '!near:own.test.evil.test', creator: '@teams_y:own.test.evil.test', bridged: false }
			],
			['@teams_rosa:own.test', '@teams_x:evil.test', '@alice:own.test']
		);
		try {
			// Two levels above the export, where a room named by its id would write.
			const outside = await mkdtemp(join(tmpdir(), 'end-of-contract-'));
			const folder = join(outside, 'inner', 'export');
			await mkdir(join(outside, 'inner'));

			expect(await runScriptAt(stub.address, STUB_TOKEN)).toBe('2 portal rooms, 1 ghosts\n');
			const exported = await runScriptAt(stub.address, STUB_TOKEN, 'export', folder);
			expect(exported).toContain('2 rooms exported into ');
			expect((await readdir(folder)).sort()).toEqual(['chat', 'index.html', 'portal']);
			expect(await readdir(outside)).toEqual(['inner']);
			const deleted = await runScriptAt(stub.address, STUB_TOKEN, 'delete');
			expect(deleted).toContain('2 rooms deleted, the names and photos of 1 ghosts erased\n');
			expect(stub.requests.filter((request) => /evil|abroad|near/u.test(request))).toEqual([]);
			expect(
				stub.requests.filter((request) => request.startsWith('DELETE /_synapse/admin/v2/'))
			).toEqual([
				'DELETE /_synapse/admin/v2/rooms/!portal:own.test',
				'DELETE /_synapse/admin/v2/rooms/!chat:own.test'
			]);
			expect(stub.requests.filter((request) => request.startsWith('PUT '))).toEqual([
				'PUT /_synapse/admin/v2/users/@teams_rosa:own.test'
			]);
		} finally {
			await stub.stop();
		}
	});

	it('keeps the folder of each room inside the export, whatever its id holds', async () => {
		const ids = [
			'!../../out:own.test',
			'!..:own.test',
			'!a/b:own.test',
			'!a_b:own.test',
			'!a b*:own.test',
			'!:own.test',
			'!fine:own.test'
		];
		const stub = await startStubHomeserver(
			ids.map((id) => ({ id, creator: '@teams_rosa:own.test', bridged: false })),
			['@teams_rosa:own.test']
		);
		try {
			// Two levels above the export, where a room named by its id would write.
			const outside = await mkdtemp(join(tmpdir(), 'end-of-contract-'));
			const folder = join(outside, 'inner', 'export');
			await mkdir(join(outside, 'inner'));

			const exported = await runScriptAt(stub.address, STUB_TOKEN, 'export', folder);

			const roomFolders = (await readdir(folder)).filter((name) => name !== 'index.html');
			expect(exported).toContain('7 rooms exported into ');
			expect(await readdir(outside)).toEqual(['inner']);
			expect(await readdir(join(outside, 'inner'))).toEqual(['export']);
			expect(roomFolders).toHaveLength(7);
			expect(roomFolders.every((name) => /^[A-Za-z0-9_-]+$/u.test(name))).toBe(true);
			expect(roomFolders).toContain('fine');
			for (const name of roomFolders) {
				expect(await readFile(join(folder, name, 'messages.json'), 'utf8')).toContain('Hello');
			}
			expect([
				...(await readFile(join(folder, 'index.html'), 'utf8')).matchAll(/href="([^"/]+)\//gu)
			]).toHaveLength(7);
		} finally {
			await stub.stop();
		}
	});
});

const STUB_TOKEN = 'a-server-admins-token';

interface StubRoom {
	readonly id: string;
	readonly creator: string;
	// A room that shows a Teams chat says so in its state.
	readonly bridged: boolean;
}

interface StubHomeserver {
	readonly address: string;
	// "<method> <path>" of each request it served, with the ids of rooms and accounts decoded.
	readonly requests: readonly string[];
	stop(): Promise<void>;
}

// A homeserver that answers the requests of the script from lists, as the server named own.test, whose
// server admin the token belongs to.
async function startStubHomeserver(
	rooms: readonly StubRoom[],
	users: readonly string[]
): Promise<StubHomeserver> {
	const requests: string[] = [];
	const events = (sender: string): object => ({
		chunk: [
			{
				type: 'm.room.message',
				event_id: '$hello',
				sender,
				origin_server_ts: 1_000,
				content: { msgtype: 'm.text', body: 'Hello' }
			}
		]
	});
	const server = createServer((request, response) => {
		const [path = '', query = ''] = (request.url ?? '').split('?');
		const method = request.method ?? 'GET';
		requests.push(`${method} ${decodeURIComponent(path)}`);
		const answer = (status: number, body: object): void => {
			response.writeHead(status, { 'content-type': 'application/json' });
			response.end(JSON.stringify(body));
		};
		const room = (id: string | undefined): StubRoom | undefined =>
			rooms.find((candidate) => candidate.id === decodeURIComponent(id ?? ''));
		if (request.headers.authorization !== `Bearer ${STUB_TOKEN}`) {
			answer(401, { errcode: 'M_UNKNOWN_TOKEN' });
			return;
		}
		const roomPath = /^\/_synapse\/admin\/v1\/rooms\/([^/]+)\/(state|messages)$/u.exec(path);
		const mediaPath = /^\/_synapse\/admin\/v1\/room\/([^/]+)\/media$/u.exec(path);
		const deletePath = /^\/_synapse\/admin\/v2\/rooms\/([^/]+)$/u.exec(path);
		if (method === 'GET' && path === '/_matrix/client/v3/account/whoami') {
			answer(200, { user_id: '@admin:own.test' });
		} else if (method === 'GET' && path === '/_synapse/admin/v1/rooms') {
			answer(200, { rooms: rooms.map(({ id, creator }) => ({ room_id: id, creator })) });
		} else if (method === 'GET' && path === '/_synapse/admin/v2/users' && query !== '') {
			answer(200, { users: users.map((name) => ({ name })) });
		} else if (method === 'GET' && roomPath?.[2] === 'state' && room(roomPath[1]) !== undefined) {
			answer(200, { state: room(roomPath[1])?.bridged === true ? [{ type: 'm.bridge' }] : [] });
		} else if (
			method === 'GET' &&
			roomPath?.[2] === 'messages' &&
			room(roomPath[1]) !== undefined
		) {
			answer(200, events(room(roomPath[1])?.creator ?? ''));
		} else if (method === 'GET' && mediaPath !== null) {
			answer(200, { local: [], remote: [] });
		} else if (method === 'DELETE' && deletePath !== null && room(deletePath[1]) !== undefined) {
			answer(200, { delete_id: 'deletion' });
		} else if (method === 'GET' && path === '/_synapse/admin/v2/rooms/delete_status/deletion') {
			answer(200, { status: 'complete' });
		} else if (method === 'PUT' && path.startsWith('/_synapse/admin/v2/users/')) {
			answer(200, {});
		} else if (method === 'DELETE' && /^\/_synapse\/admin\/v1\/users\/[^/]+\/media$/u.test(path)) {
			answer(200, { total: 0 });
		} else {
			answer(404, { errcode: 'M_NOT_FOUND' });
		}
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (address === null || typeof address === 'string') throw new Error('The stub has no port');
	return {
		address: `http://127.0.0.1:${address.port}`,
		requests,
		stop: () =>
			new Promise<void>((resolve, reject) => {
				server.close((error) => (error === undefined ? resolve() : reject(error)));
			})
	};
}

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

interface ExportedMessage {
	readonly sender: string;
	readonly text: string | null;
	readonly edited: boolean;
	// Its name in the chat, and its bytes.
	readonly file: readonly [string, Buffer] | null;
}

interface Export {
	readonly index: string;
	readonly roomFolder: string;
	readonly page: string;
	readonly messages: readonly ExportedMessage[];
}

const exportedRoom = z.object({
	messages: z.array(
		z.object({
			sender: z.string(),
			text: z.string().nullable(),
			edited: z.boolean(),
			file: z.object({ name: z.string(), path: z.string() }).nullable()
		})
	)
});

// The export of a single room.
async function readExport(folder: string): Promise<Export> {
	const roomFolders = (await readdir(folder)).filter((name) => name !== 'index.html');
	expect(roomFolders).toHaveLength(1);
	const roomFolder = roomFolders[0] ?? '';
	const read = (...path: readonly string[]): Promise<Buffer> => readFile(join(folder, ...path));
	const { messages } = exportedRoom.parse(
		JSON.parse((await read(roomFolder, 'messages.json')).toString())
	);
	return {
		index: (await read('index.html')).toString(),
		roomFolder,
		page: (await read(roomFolder, 'messages.html')).toString(),
		messages: await Promise.all(
			messages.map(async ({ file, ...message }) => ({
				...message,
				file: file === null ? null : ([file.name, await read(roomFolder, file.path)] as const)
			}))
		)
	};
}

// What the script says, on both of its outputs.
function runScript(
	running: Stack,
	accessToken: string,
	...action: readonly string[]
): Promise<string> {
	return runScriptAt(running.homeserverUrl, accessToken, ...action);
}

async function runScriptAt(
	address: string,
	accessToken: string,
	...action: readonly string[]
): Promise<string> {
	const { stdout, stderr } = await promisify(execFile)(SCRIPT, [address, ...action], {
		env: { ...process.env, SYNAPSE_ADMIN_TOKEN: accessToken }
	});
	return stdout + stderr;
}

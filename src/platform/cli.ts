import { readFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { parseArgs } from 'node:util';

import { API_PREFIX } from './api.js';

// The platform's command line, for the platform admins: `node dist/platform/cli.js` in the image,
// as in the platform's pod, or `npm run platform` from the sources. It calls the admin API at
// PLATFORM_URL, the internal listener, with PLATFORM_ADMIN_TOKEN, prints the API's answer, and
// ends with 0 on success, 1 otherwise.
const USAGE = [
	'usage: platform bridges list',
	'       platform bridges create --organization <id> --server-name <name>',
	'                               --homeserver-url <url> --twake-chat-url <url>',
	'                               --tenants <file of the tenants, as the bridge reads TENANTS>'
].join('\n');

async function run(args: readonly string[]): Promise<number> {
	const url = process.env['PLATFORM_URL'];
	const token = process.env['PLATFORM_ADMIN_TOKEN'];
	if (url === undefined || url === '' || token === undefined || token === '') {
		process.stderr.write('PLATFORM_URL and PLATFORM_ADMIN_TOKEN are needed\n');
		return 1;
	}
	const [group, command, ...rest] = args;
	if (group === 'bridges' && command === 'list') {
		return callApi(url, token, 'GET', '/bridges');
	}
	if (group === 'bridges' && command === 'create') {
		const { values } = parseArgs({
			args: [...rest],
			options: {
				organization: { type: 'string' },
				'server-name': { type: 'string' },
				'homeserver-url': { type: 'string' },
				'twake-chat-url': { type: 'string' },
				tenants: { type: 'string' }
			},
			strict: true
		});
		if (values.tenants === undefined) {
			process.stderr.write(`${USAGE}\n`);
			return 1;
		}
		return callApi(url, token, 'POST', '/bridges', {
			organizationId: values.organization,
			serverName: values['server-name'],
			homeserverUrl: values['homeserver-url'],
			twakeChatUrl: values['twake-chat-url'],
			tenants: JSON.parse(await readFile(values.tenants, 'utf8')) as unknown
		});
	}
	process.stderr.write(`${USAGE}\n`);
	return 1;
}

// A creation answers once its bridge is ready, which may take minutes: the request waits without
// a timeout of its own, where fetch gives up on an answer after five.
async function callApi(
	url: string,
	token: string,
	method: string,
	path: string,
	body?: unknown
): Promise<number> {
	const target = new URL(`${url.replace(/\/+$/, '')}${API_PREFIX}${path}`);
	const payload = body === undefined ? undefined : JSON.stringify(body);
	try {
		const answer = await new Promise<IncomingMessage>((resolve, reject) => {
			const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
			const sent = send(
				target,
				{
					method,
					headers: {
						authorization: `Bearer ${token}`,
						...(payload === undefined ? {} : { 'content-type': 'application/json' })
					}
				},
				resolve
			);
			sent.on('error', reject);
			sent.end(payload);
		});
		const chunks: Buffer[] = [];
		for await (const chunk of answer) chunks.push(chunk as Buffer);
		process.stdout.write(`${Buffer.concat(chunks).toString('utf8')}\n`);
		const status = answer.statusCode ?? 0;
		return status >= 200 && status < 300 ? 0 : 1;
	} catch {
		process.stderr.write(`The platform did not answer at ${target.origin}\n`);
		return 1;
	}
}

process.exitCode = await run(process.argv.slice(2));

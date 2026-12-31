import { readFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { parseArgs } from 'node:util';

import { readField } from '../infra/errors.js';
import { API_PREFIX } from './api.js';

// The platform's command line, for the platform admins: `node dist/platform/cli.js` in the image,
// as in the platform's pod, or `npm run platform` from the sources. It calls the admin API at
// PLATFORM_URL, the internal listener, with PLATFORM_ADMIN_TOKEN, prints the API's answer, and
// ends with 0 on success, 1 otherwise.
const USAGE = [
	'usage: platform bridges list',
	'       platform bridges show <bridge id>',
	'       platform bridges create --organization <id> --server-name <name>',
	'                               --homeserver-url <url> --twake-chat-url <url>',
	'                               [--tenants <file of the tenants, as the bridge reads TENANTS>]',
	'                               (without tenants, the bridge waits for its home tenant)',
	"                               [--language <the bridge's language: de, en, es, fr, it, ru or vi>]",
	'                               (French when none is given)',
	'       platform bridges set-tenants <bridge id> --tenants <file, as the bridge reads TENANTS>',
	'                               (without a home tenant, the bridge ends its links and waits)',
	'       platform bridges set-allowlist <bridge id> --allowlist <file, as the bridge reads ALLOWLIST>',
	'       platform bridges set-language <bridge id>',
	"                               --language <the bridge bot's: de, en, es, fr, it, ru or vi>",
	'       platform bridges set-file-urls <bridge id> --enabled <true|false>',
	'                               (whether a file sent from Twake Chat reaches Teams as an address',
	'                               that opens for whoever has it, or not at all)',
	'       platform bridges set-homeserver-url <bridge id> --homeserver-url <url>',
	"                               (the bridge's process starts again at that address, links kept)",
	'       platform bridges follow-homeserver-pattern <bridge id>',
	"                               (the address the platform's pattern gives, now and at each start)",
	'       platform bridges agreement <bridge id>',
	'       platform bridges record-agreement <bridge id> --signatory <name> --position <what they are>',
	'                               --signed-on <YYYY-MM-DD>',
	'                               (signed on paper: an organization admin accepts it in Twake Pro)',
	'       platform bridges connection-url <bridge id> --role <home|partner>',
	'                               [--people <file of the people the tenant gives access to>]',
	'                               ([{ "matrixUserId": "@…", "email": "…" }], the address of a person on',
	'                               the allowlist being optional; without people, the allowlist names',
	'                               them once the tenant is connected)',
	'       platform bridges connection-url <bridge id> --tenant <tenant id>',
	'       platform bridges connection-urls <bridge id>',
	'       platform bridges revoke-connection-url <bridge id> <connection id>',
	'       platform bridges statement <bridge id> <month, as YYYY-MM>',
	'       platform bridges allowlist <bridge id>',
	'       platform bridges delete <bridge id>',
	'       platform statements show <month, as YYYY-MM>',
	'       platform trace list [--organization <id>] [--limit <count>] [--before <cursor>]'
].join('\n');

// The commands that set one of a bridge's settings from a JSON file, by the option that names it.
const SETTING_COMMANDS = new Map([
	['set-tenants', 'tenants'],
	['set-allowlist', 'allowlist']
]);

interface ApiRequest {
	readonly method: string;
	readonly path: string;
	readonly body?: unknown;
}

// A command line the usage does not describe, or a file it names that is not JSON.
class CommandLineError extends Error {
	override readonly name = 'CommandLineError';
}

async function run(args: readonly string[]): Promise<number> {
	const url = process.env['PLATFORM_URL'];
	const token = process.env['PLATFORM_ADMIN_TOKEN'];
	if (url === undefined || url === '' || token === undefined || token === '') {
		process.stderr.write('PLATFORM_URL and PLATFORM_ADMIN_TOKEN are needed\n');
		return 1;
	}
	let request: ApiRequest;
	try {
		request = await readRequest(args);
	} catch (error: unknown) {
		if (!(error instanceof CommandLineError)) throw error;
		process.stderr.write(`${error.message === '' ? '' : `${error.message}\n`}${USAGE}\n`);
		return 1;
	}
	return callApi(url, token, request);
}

async function readRequest(args: readonly string[]): Promise<ApiRequest> {
	const [group, command, ...rest] = args;
	if (group === 'statements') {
		const [month, ...more] = rest;
		if (command !== 'show' || month === undefined || more.length > 0) {
			throw new CommandLineError('');
		}
		return { method: 'GET', path: `/statements/${encodeURIComponent(month)}` };
	}
	if (group === 'trace') {
		if (command !== 'list') throw new CommandLineError('');
		const values = readOptions(rest, ['organization', 'limit', 'before']);
		const query = new URLSearchParams(values);
		return { method: 'GET', path: `/trace${query.size === 0 ? '' : `?${query.toString()}`}` };
	}
	if (group !== 'bridges') throw new CommandLineError('');
	if (command === 'list') return { method: 'GET', path: '/bridges' };
	if (command === 'create') {
		const values = readOptions(rest, [
			'organization',
			'server-name',
			'homeserver-url',
			'twake-chat-url',
			'tenants',
			'language'
		]);
		const tenants = values.get('tenants');
		return {
			method: 'POST',
			path: '/bridges',
			body: {
				organizationId: values.get('organization'),
				serverName: values.get('server-name'),
				homeserverUrl: values.get('homeserver-url'),
				twakeChatUrl: values.get('twake-chat-url'),
				language: values.get('language'),
				tenants: tenants === undefined ? undefined : await readJsonFile(tenants)
			}
		};
	}
	const [bridgeId, ...options] = rest;
	// An option in place of the bridge's id means the id was forgotten.
	if (bridgeId === undefined || bridgeId.startsWith('-')) throw new CommandLineError('');
	const bridgePath = `/bridges/${encodeURIComponent(bridgeId)}`;
	if (command === 'show') return { method: 'GET', path: bridgePath };
	if (command === 'delete') {
		if (options.length > 0) throw new CommandLineError('');
		return { method: 'DELETE', path: bridgePath };
	}
	if (command === 'statement') {
		const [month, ...more] = options;
		if (month === undefined || more.length > 0) throw new CommandLineError('');
		return { method: 'GET', path: `${bridgePath}/statements/${encodeURIComponent(month)}` };
	}
	if (command === 'agreement') {
		if (options.length > 0) throw new CommandLineError('');
		return { method: 'GET', path: `${bridgePath}/agreement` };
	}
	if (command === 'record-agreement') {
		const values = readOptions(options, ['signatory', 'position', 'signed-on']);
		if (values.size < 3) throw new CommandLineError('');
		return {
			method: 'POST',
			path: `${bridgePath}/agreement`,
			body: {
				signatory: values.get('signatory'),
				position: values.get('position'),
				signedOn: values.get('signed-on')
			}
		};
	}
	if (command === 'connection-url') {
		// A connection URL is for a role, and may choose its people, and an update URL is for a connected
		// tenant: one or the other.
		const values = readOptions(options, ['role', 'people', 'tenant']);
		const role = values.get('role');
		const people = values.get('people');
		const tenant = values.get('tenant');
		if ((role === undefined) === (tenant === undefined)) throw new CommandLineError('');
		if (people !== undefined && role === undefined) throw new CommandLineError('');
		return {
			method: 'POST',
			path: `${bridgePath}/connections`,
			body:
				role === undefined
					? { tenantId: tenant }
					: { role, people: people === undefined ? undefined : await readJsonFile(people) }
		};
	}
	if (command === 'connection-urls') {
		if (options.length > 0) throw new CommandLineError('');
		return { method: 'GET', path: `${bridgePath}/connections` };
	}
	if (command === 'revoke-connection-url') {
		const [connectionId, ...more] = options;
		if (connectionId === undefined || connectionId.startsWith('-') || more.length > 0) {
			throw new CommandLineError('');
		}
		return {
			method: 'DELETE',
			path: `${bridgePath}/connections/${encodeURIComponent(connectionId)}`
		};
	}
	if (command === 'allowlist') {
		if (options.length > 0) throw new CommandLineError('');
		return { method: 'GET', path: `${bridgePath}/allowlist` };
	}
	if (command === 'set-language') {
		const language = readOptions(options, ['language']).get('language');
		if (language === undefined) throw new CommandLineError('');
		return { method: 'PUT', path: `${bridgePath}/language`, body: { language } };
	}
	if (command === 'set-file-urls') {
		const enabled = readOptions(options, ['enabled']).get('enabled');
		if (enabled !== 'true' && enabled !== 'false') throw new CommandLineError('');
		return {
			method: 'PUT',
			path: `${bridgePath}/file-urls`,
			body: { enabled: enabled === 'true' }
		};
	}
	if (command === 'set-homeserver-url') {
		const homeserverUrl = readOptions(options, ['homeserver-url']).get('homeserver-url');
		if (homeserverUrl === undefined) throw new CommandLineError('');
		return { method: 'PUT', path: `${bridgePath}/homeserver-url`, body: { homeserverUrl } };
	}
	if (command === 'follow-homeserver-pattern') {
		if (options.length > 0) throw new CommandLineError('');
		return {
			method: 'PUT',
			path: `${bridgePath}/homeserver-url`,
			body: { followPattern: true }
		};
	}
	const settingName = SETTING_COMMANDS.get(command ?? '');
	if (settingName === undefined) throw new CommandLineError('');
	const file = readOptions(options, [settingName]).get(settingName);
	if (file === undefined) throw new CommandLineError('');
	return { method: 'PUT', path: `${bridgePath}/${settingName}`, body: await readJsonFile(file) };
}

// The options given among the names, each with a value.
function readOptions(args: readonly string[], names: readonly string[]): Map<string, string> {
	try {
		const { values } = parseArgs({
			args: [...args],
			options: Object.fromEntries(names.map((name) => [name, { type: 'string' as const }])),
			strict: true
		});
		return new Map(
			Object.entries(values).flatMap(([name, value]) =>
				typeof value === 'string' ? [[name, value]] : []
			)
		);
	} catch (error: unknown) {
		// parseArgs says what it did not take, from the admin's own command line.
		if (String(readField(error, 'code')).startsWith('ERR_PARSE_ARGS')) {
			throw new CommandLineError(error instanceof Error ? error.message : '');
		}
		throw error;
	}
}

async function readJsonFile(file: string): Promise<unknown> {
	let text: string;
	try {
		text = await readFile(file, 'utf8');
	} catch (error: unknown) {
		throw new CommandLineError(`Cannot read ${file}: ${String(readField(error, 'code'))}`);
	}
	try {
		return JSON.parse(text) as unknown;
	} catch {
		throw new CommandLineError(`${file} is not JSON`);
	}
}

// A creation or a change answers once its bridge is ready, and a deletion once the bridge's
// notices reached the homeserver, which may take minutes: the request waits without a timeout of
// its own, where fetch gives up on an answer after five.
async function callApi(url: string, token: string, request: ApiRequest): Promise<number> {
	const target = new URL(`${url.replace(/\/+$/, '')}${API_PREFIX}${request.path}`);
	const payload = request.body === undefined ? undefined : JSON.stringify(request.body);
	try {
		const answer = await new Promise<IncomingMessage>((resolve, reject) => {
			const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
			const sent = send(
				target,
				{
					method: request.method,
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

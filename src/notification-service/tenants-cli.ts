import { parseArgs } from 'node:util';

import { z } from 'zod';

import { httpUrl, isSecureOrLocal, serverName, tenantId } from '../config.js';
import { connectDatabase, type DatabaseHandle } from '../infra/db.js';
import { readField, summarizeError } from '../infra/errors.js';
import { makeLogger, NOTIFICATION_SERVICE_NAME } from '../infra/logger.js';
import { loadTenantCommandSettings, teamsAppCatalogId, type HomeTenant } from './config.js';
import { addTenant, listTenants, removeTenant } from './modules/tenant-registry/changes.js';

// The commands on the tenant registry, for the bridge admin: `node
// dist/notification-service/tenants-cli.js` in the image, as in the service's pod, or `npm run
// tenants:notification-service` from the sources. They read and change the database of the service,
// which goes by it at once, print what they read or did as JSON, and end with 0 on success, 1
// otherwise.
const USAGE = [
	'usage: tenants list',
	'       tenants add --tenant <tenant id> --server-name <the server name in its users’ Matrix ids>',
	'                   --homeserver-url <the public base URL of the homeserver>',
	'                   [--teams-app-catalog-id <the Teams app’s id in the tenant’s own app catalog>]',
	'       tenants remove <tenant id>',
	'                   (erases its pairings and its activity notifications)'
].join('\n');

// The service sends the homeserver its users' OpenID tokens, hence HTTPS, and calls it at paths of
// its own.
const homeserverUrl = httpUrl
	.refine((url) => isSecureOrLocal(new URL(url)), { error: 'Not an https URL' })
	.refine(isOriginAlone, { error: 'More than the address of a server' })
	.transform((url) => new URL(url).origin);

const tenantOptions = z
	.object({
		tenant: tenantId,
		'server-name': serverName,
		'homeserver-url': homeserverUrl,
		'teams-app-catalog-id': teamsAppCatalogId.optional()
	})
	.transform((options) => ({
		id: options.tenant,
		homeserver: { url: options['homeserver-url'], name: options['server-name'] },
		catalogAppId: options['teams-app-catalog-id'] ?? null
	}));

type Command =
	| { readonly kind: 'list' }
	| { readonly kind: 'add'; readonly tenant: HomeTenant }
	| { readonly kind: 'remove'; readonly tenantId: string };

// A command line the usage does not describe.
class CommandLineError extends Error {
	override readonly name = 'CommandLineError';
}

// What the command read or did is the only output on stdout.
const logger = makeLogger(NOTIFICATION_SERVICE_NAME, 'info', process.stderr.fd);

async function run(args: readonly string[]): Promise<number> {
	let command: Command;
	try {
		command = readCommand(args);
	} catch (error: unknown) {
		if (!(error instanceof CommandLineError)) throw error;
		process.stderr.write(`${error.message === '' ? '' : `${error.message}\n`}${USAGE}\n`);
		return 1;
	}
	const settings = loadTenantCommandSettings(process.env);
	if (!settings.ok) {
		logger.fatal({ invalidSettings: settings.invalid }, 'invalid environment');
		return 1;
	}
	const database = connectDatabase(settings.value.databaseUrl);
	try {
		return await runCommand(database, command);
	} catch (error: unknown) {
		logger.fatal({ error: summarizeError(error) }, 'tenant command failed');
		return 1;
	} finally {
		await database.close();
	}
}

function readCommand(args: readonly string[]): Command {
	const [name, ...rest] = args;
	if (name === 'list' && rest.length === 0) return { kind: 'list' };
	if (name === 'add') return { kind: 'add', tenant: readTenant(rest) };
	const [id, ...more] = rest;
	if (name === 'remove' && id !== undefined && more.length === 0) {
		const parsed = tenantId.safeParse(id);
		if (!parsed.success) throw new CommandLineError(`${id}: ${describeIssues(parsed.error)}`);
		return { kind: 'remove', tenantId: parsed.data };
	}
	throw new CommandLineError('');
}

function readTenant(args: readonly string[]): HomeTenant {
	const string = { type: 'string' } as const;
	let values: Readonly<Record<string, string | undefined>>;
	try {
		({ values } = parseArgs({
			args: [...args],
			options: {
				tenant: string,
				'server-name': string,
				'homeserver-url': string,
				'teams-app-catalog-id': string
			},
			strict: true
		}));
	} catch (error: unknown) {
		// parseArgs says what it did not take, from the admin's own command line.
		if (String(readField(error, 'code')).startsWith('ERR_PARSE_ARGS')) {
			throw new CommandLineError(error instanceof Error ? error.message : '');
		}
		throw error;
	}
	const parsed = tenantOptions.safeParse(values);
	if (!parsed.success) throw new CommandLineError(describeIssues(parsed.error, values));
	return parsed.data;
}

// Each option that is missing or not taken, on a line of its own.
function describeIssues(
	error: z.ZodError,
	values: Readonly<Record<string, string | undefined>> = {}
): string {
	return error.issues
		.map(({ path: [option], message }) => {
			if (option === undefined) return message;
			return `--${String(option)}: ${values[String(option)] === undefined ? 'Missing' : message}`;
		})
		.join('\n');
}

function isOriginAlone(value: string): boolean {
	const { pathname, search, hash, username, password } = new URL(value);
	return pathname === '/' && [search, hash, username, password].every((part) => part === '');
}

async function runCommand(database: DatabaseHandle, command: Command): Promise<number> {
	switch (command.kind) {
		case 'list':
			print(
				(await listTenants(database)).map((held) => ({ ...summarize(held), addedAt: held.addedAt }))
			);
			return 0;
		case 'add':
			if (!(await addTenant(database, command.tenant))) {
				process.stderr.write(`The registry already holds the tenant ${command.tenant.id}\n`);
				return 1;
			}
			print(summarize(command.tenant));
			return 0;
		case 'remove': {
			const erased = await removeTenant(database, command.tenantId);
			if (erased === null) {
				process.stderr.write(`The registry does not hold the tenant ${command.tenantId}\n`);
				return 1;
			}
			print({ tenantId: command.tenantId, erased });
			return 0;
		}
	}
}

function summarize({ id, homeserver, catalogAppId }: HomeTenant): Readonly<Record<string, string>> {
	return {
		tenantId: id,
		serverName: homeserver.name,
		homeserverUrl: homeserver.url,
		...(catalogAppId === null ? {} : { teamsAppCatalogId: catalogAppId })
	};
}

function print(value: unknown): void {
	process.stdout.write(`${JSON.stringify(value)}\n`);
}

process.exitCode = await run(process.argv.slice(2));

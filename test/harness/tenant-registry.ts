import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { findInvalidSettingsInLog } from './notification-service.js';
import { runCommandToItsEnd, type EndedCommand, type ServiceEnv } from './service-process.js';

const COMMAND = 'src/notification-service/tenants-cli.ts';

// A home tenant as a command of the service writes one down: its id, and its organization's
// homeserver.
const writtenTenant = z.strictObject({
	tenantId: z.string(),
	serverName: z.string(),
	homeserverUrl: z.string()
});
const listedTenant = writtenTenant.extend({ addedAt: z.iso.datetime() });
const removedTenant = z.strictObject({
	tenantId: z.string(),
	erased: z.strictObject({ pairings: z.number(), waitingActivityNotifications: z.number() })
});

export type WrittenTenant = z.infer<typeof writtenTenant>;
export type ListedTenant = z.infer<typeof listedTenant>;
export type RemovedTenant = z.infer<typeof removedTenant>;

// The settings of a deployment that serves several home tenants: none names a home tenant nor its
// homeserver, which are in the database's tenant registry, and one names the tenant that registers
// the Teams app's Entra app.
export function makeRegistrySettings(databaseUrl: string): ServiceEnv {
	return {
		DATABASE_URL: databaseUrl,
		HOME_TENANT_ID: '',
		HOMESERVER_URL: '',
		HOMESERVER_NAME: '',
		MICROSOFT_APP_TENANT_ID: randomUUID()
	};
}

// The bridge admin's commands on the tenant registry of one database, with the settings of the
// service whose database it is.
export class TenantRegistryCommands {
	readonly #env: ServiceEnv;

	constructor(env: ServiceEnv) {
		this.#env = env;
	}

	async run(...args: string[]): Promise<EndedCommand> {
		return runCommandToItsEnd(COMMAND, args, this.#env);
	}

	async add(tenant: WrittenTenant): Promise<WrittenTenant> {
		const ended = await this.run('add', ...makeOptions(tenant));
		return writtenTenant.parse(readAnswer(ended));
	}

	async list(): Promise<ListedTenant[]> {
		return z.array(listedTenant).parse(readAnswer(await this.run('list')));
	}

	async remove(tenantId: string): Promise<RemovedTenant> {
		return removedTenant.parse(readAnswer(await this.run('remove', tenantId)));
	}
}

export function makeOptions(tenant: WrittenTenant): string[] {
	return [
		'--tenant',
		tenant.tenantId,
		'--server-name',
		tenant.serverName,
		'--homeserver-url',
		tenant.homeserverUrl
	];
}

// What a command that did what it was asked printed, with nothing on its standard error.
function readAnswer(ended: EndedCommand): unknown {
	if (ended.exitCode !== 0 || ended.stderr.length > 0) {
		throw new Error(`The command failed:\n${ended.stderr.join('\n')}`);
	}
	return JSON.parse(ended.stdout);
}

// The settings a command found missing or wrong, in the service's own words.
export function findRefusedSettings(ended: EndedCommand): unknown {
	return findInvalidSettingsInLog(ended.stderr);
}

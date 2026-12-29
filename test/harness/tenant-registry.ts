import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import { z } from 'zod';

import { makeMessagePush, type NewMessage } from './activity-notifications.js';
import type { LogGuard } from './log-guard.js';
import {
	findInvalidSettingsInLog,
	startReadyService,
	type ActivityNotificationAttempt,
	type NotificationServices,
	type RunningNotificationService,
	type TestHomeserver
} from './notification-service.js';
import { pairSession, registerColleague, type Colleague } from './pairing.js';
import { createDatabase } from './postgres.js';
import { postPush } from './push-gateway.js';
import { runCommandToItsEnd, type EndedCommand, type ServiceEnv } from './service-process.js';
import { SERVER_NAME } from './synapse.js';
import { waitForValue } from './wait.js';

const COMMAND = 'src/notification-service/tenants-cli.ts';

// A home tenant as a command of the service writes one down: its id, its organization's homeserver,
// and the Teams app's id in its app catalog where the bridge admin gave one.
const writtenTenant = z.strictObject({
	tenantId: z.string(),
	serverName: z.string(),
	homeserverUrl: z.string(),
	teamsAppCatalogId: z.string().optional()
});
const listedTenant = writtenTenant.extend({ addedAt: z.iso.datetime() });
const removedTenant = z.strictObject({
	tenantId: z.string(),
	erased: z.strictObject({ pairings: z.number(), waitingActivityNotifications: z.number() })
});

export type WrittenTenant = z.infer<typeof writtenTenant>;
export type ListedTenant = z.infer<typeof listedTenant>;
export type RemovedTenant = z.infer<typeof removedTenant>;

// A notification service that goes by the tenant registry of its database, and the bridge admin's
// commands on it.
export interface RegistryService {
	readonly service: RunningNotificationService;
	readonly registry: TenantRegistryCommands;
	readonly settings: ServiceEnv;
	readonly databaseUrl: string;
}

// A Teams colleague of a home tenant who paired a session, whose pushkey the answer gave.
export interface PairedColleague extends Colleague {
	readonly tenantId: string;
	readonly pushkey: string;
}

// Such a service on a database of its own, once it is ready, with an empty registry.
export async function startRegistryService(
	services: NotificationServices,
	homeserver: TestHomeserver,
	overrides: ServiceEnv = {}
): Promise<RegistryService> {
	const databaseUrl = await createDatabase(inject('postgresAdminUrl'));
	const settings = { ...makeRegistrySettings(databaseUrl), ...overrides };
	const service = await startReadyService(services, homeserver, settings);
	return { service, registry: new TenantRegistryCommands(settings), settings, databaseUrl };
}

// A home tenant whose organization runs the homeserver.
export function makeTenantOf({ url }: TestHomeserver): WrittenTenant {
	return { tenantId: randomUUID(), serverName: SERVER_NAME, homeserverUrl: url };
}

// Adds a home tenant of its own for a new Teams colleague of the homeserver, who pairs there.
export async function pairInNewTenant(
	running: RegistryService,
	homeserver: TestHomeserver,
	logGuard: LogGuard
): Promise<PairedColleague> {
	const { tenantId } = await running.registry.add(makeTenantOf(homeserver));
	return pairInTenant(running, homeserver, logGuard, tenantId);
}

// A new Teams colleague of the homeserver, who pairs in a home tenant that the registry holds.
export async function pairInTenant(
	{ service }: RegistryService,
	homeserver: TestHomeserver,
	logGuard: LogGuard,
	tenantId: string
): Promise<PairedColleague> {
	const { session, teamsUserId } = await registerColleague(homeserver, logGuard);
	const pushkey = await pairSession(service, session, teamsUserId, logGuard, { tenantId });
	return { session, teamsUserId, tenantId, pushkey };
}

// The homeserver's push of the message to the Teams colleague's paired session.
export async function pushMessage(
	{ service }: Pick<RegistryService, 'service'>,
	{ pushkey }: PairedColleague,
	message: NewMessage
): Promise<void> {
	const { status } = await postPush(service, makeMessagePush(pushkey, message));
	if (status !== 200) throw new Error(`The push gateway answered ${status}`);
}

// The calls Microsoft got for the Teams colleague, in their order.
export async function listAttemptsFor(
	{ service }: Pick<RegistryService, 'service'>,
	{ tenantId, teamsUserId }: PairedColleague
): Promise<ActivityNotificationAttempt[]> {
	const attempts = await service.simulator.listAttempts();
	return attempts.filter(
		(attempt) => attempt.tenantId === tenantId && attempt.teamsUserId === teamsUserId
	);
}

// How long after its push the message's activity notification leaves for the Teams colleague, who
// has none that waits.
export async function measureWait(
	running: Pick<RegistryService, 'service'>,
	colleague: PairedColleague,
	message: NewMessage
): Promise<number> {
	const before = (await listAttemptsFor(running, colleague)).length;
	const pushedAt = Date.now();
	await pushMessage(running, colleague, message);
	const attempt = await waitForValue(
		async () => (await listAttemptsFor(running, colleague))[before] ?? null,
		'the activity notification to leave',
		{ intervalMs: 50 }
	);
	return attempt.at - pushedAt;
}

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
		tenant.homeserverUrl,
		...(tenant.teamsAppCatalogId === undefined
			? []
			: ['--teams-app-catalog-id', tenant.teamsAppCatalogId])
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

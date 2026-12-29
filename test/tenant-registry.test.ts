import { randomUUID } from 'node:crypto';
import { describe, expect, inject, it } from 'vitest';

import {
	makeMessagePush,
	makeNewMessage,
	type NewMessage
} from './harness/activity-notifications.js';
import { makeStatusAlone } from './harness/client-routes.js';
import type { LogGuard } from './harness/log-guard.js';
import {
	fetchActivityNotificationCount,
	fetchPairingCount,
	fetchPushCount
} from './harness/metrics.js';
import {
	listLogLines,
	SERVICE_START_WAIT,
	startReadyService,
	useHomeserver,
	useNotificationServices,
	type RunningNotificationService
} from './harness/notification-service.js';
import {
	PAIRING_ID,
	pairSession,
	registerColleague,
	requestPairing,
	requestTokens
} from './harness/pairing.js';
import {
	createDatabase,
	dumpDatabase,
	migrateUpTo,
	NOTIFICATION_SERVICE_MIGRATIONS,
	removeTenantDuring,
	saveOlderPairing
} from './harness/postgres.js';
import { ACCEPTED, makeRejection, postPush } from './harness/push-gateway.js';
import { isLive, isReady } from './harness/stack.js';
import { SERVER_NAME } from './harness/synapse.js';
import {
	findRefusedSettings,
	makeOptions,
	makeRegistrySettings,
	makeTenantOf,
	pairInNewTenant,
	pairInTenant,
	startRegistryService,
	TenantRegistryCommands,
	type PairedColleague,
	type RegistryService
} from './harness/tenant-registry.js';
import { waitUntil } from './harness/wait.js';

// The tenant whose own key the simulator publishes beside the keys of every tenant: Microsoft
// publishes some of its personal accounts' tenant, whose id this is.
const TENANT_WITH_ITS_OWN_KEY = '9188040d-6c67-4c5b-b112-36a304b66dad';
// What the tab reads of a refusal to pair: a status and nothing more.
const REFUSAL = makeStatusAlone(401);

// The tenant registry of a notification service that serves several home tenants (#507): Matrix
// clients play the Teams colleagues' tabs, each on their organization's homeserver, and the simulator
// signs their Teams tokens and receives their activity notifications.
describe('the tenant registry', () => {
	const homeserver = useHomeserver();
	const otherHomeserver = useHomeserver();
	const services = useNotificationServices();

	// The test's canaries, which the harness's helpers add the tokens, the pushkeys and the Teams
	// colleagues to.
	const getLogGuard = (): LogGuard => services().logGuard;
	const makeMessage = (): NewMessage => makeNewMessage(getLogGuard());

	const startService = (): Promise<RegistryService> =>
		startRegistryService(services(), homeserver());
	const pairColleague = (running: RegistryService): Promise<PairedColleague> =>
		pairInNewTenant(running, homeserver(), getLogGuard());

	const waitForSent = async (
		{ metricsUrl }: RunningNotificationService,
		count: number
	): Promise<void> => {
		await waitUntil(
			async () => (await fetchActivityNotificationCount(metricsUrl, 'sent')) === count,
			`${count} activity notifications to be sent`
		);
	};

	it('goes at once by the home tenants the bridge admin adds to it, lists and removes, while the service runs', async () => {
		const { service, registry } = await startService();
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());
		const tenant = makeTenantOf(homeserver());
		const { tenantId } = tenant;
		const requestTokensOfTenant = (): ReturnType<typeof requestTokens> =>
			requestTokens(service, session, { teamsUserId, tenantId }, getLogGuard());

		expect(await registry.list()).toEqual([]);
		expect(await requestPairing(service, await requestTokensOfTenant())).toEqual(REFUSAL);

		// Entra shows ids in lowercase, and an admin may copy a URL with its slash.
		const typed = {
			...tenant,
			tenantId: tenantId.toUpperCase(),
			homeserverUrl: `${tenant.homeserverUrl}/`
		};
		expect(await registry.add(typed)).toEqual(tenant);
		expect(await registry.list()).toEqual([{ ...tenant, addedAt: expect.any(String) }]);
		await pairSession(service, session, teamsUserId, getLogGuard(), { tenantId });

		expect(await registry.remove(tenantId)).toEqual({
			tenantId,
			erased: { pairings: 1, waitingActivityNotifications: 0 }
		});
		expect(await registry.list()).toEqual([]);
		expect(await requestPairing(service, await requestTokensOfTenant())).toEqual(REFUSAL);

		// The line names the tenant, which the bridge admin may have to add.
		const refused = { reason: 'teams_token', check: 'issuer', tenantId };
		expect(listLogLines(service, 'pairing refused')).toEqual([
			expect.objectContaining(refused),
			expect.objectContaining(refused)
		]);
		expect(listLogLines(service, 'pairing made')).toEqual([
			expect.objectContaining({ pairingId: expect.stringMatching(PAIRING_ID), tenantId })
		]);
		expect(await fetchPairingCount(service.metricsUrl, 'teams_token_refused')).toBe(2);
	});

	it('refuses, naming why and changing nothing, to add a home tenant it holds, to remove one it does not hold, and a command line it does not take', async () => {
		const { registry } = await startService();
		const { tenantId } = await registry.add(makeTenantOf(homeserver()));
		const listed = await registry.list();
		const unknownId = randomUUID();

		const again = {
			tenantId,
			serverName: 'sponsor.example',
			homeserverUrl: 'https://matrix.sponsor.example'
		};
		expect(await registry.run('add', ...makeOptions(again))).toMatchObject({
			exitCode: 1,
			stderr: [`The registry already holds the tenant ${tenantId}`]
		});
		expect(await registry.run('remove', unknownId)).toMatchObject({
			exitCode: 1,
			stderr: [`The registry does not hold the tenant ${unknownId}`]
		});
		const wrong = [
			...['--tenant', 'sponsor', '--homeserver-url', 'http://matrix.sponsor.example/chat'],
			...['--teams-app-catalog-id', 'twake-chat']
		];
		const refused = await registry.run('add', ...wrong);
		expect(refused.exitCode).toBe(1);
		expect(refused.stderr.slice(0, 6)).toEqual([
			'--tenant: Not a tenant id',
			'--server-name: Missing',
			'--homeserver-url: Not an https URL',
			'--homeserver-url: More than the address of a server',
			'--teams-app-catalog-id: Not an app id',
			'usage: tenants list'
		]);

		expect(await registry.list()).toEqual(listed);
	});

	it("takes no command where the settings name the service's only home tenant, nor without a database", async () => {
		const homeTenantAlone = new TenantRegistryCommands({
			DATABASE_URL: 'postgresql://service@database.invalid/service',
			HOME_TENANT_ID: randomUUID()
		});

		const refused = await homeTenantAlone.run('list');
		expect(refused.exitCode).toBe(1);
		expect(findRefusedSettings(refused)).toEqual([
			{
				key: 'HOME_TENANT_ID',
				problem: 'Names the only home tenant: the database has no tenant registry'
			}
		]);
		const unset = await new TenantRegistryCommands({}).run('list');
		expect(unset.exitCode).toBe(1);
		expect(findRefusedSettings(unset)).toEqual([{ key: 'DATABASE_URL', problem: 'Missing' }]);
	});

	it("checks an OpenID token at the homeserver of the Teams token's home tenant alone: one that another tenant's homeserver vouches for pairs nobody", async () => {
		const { service, registry } = await startService();
		const { tenantId } = await registry.add(makeTenantOf(homeserver()));
		const { tenantId: otherTenantId } = await registry.add(makeTenantOf(otherHomeserver()));
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());
		const other = await registerColleague(otherHomeserver(), getLogGuard());

		const crossed = { teamsUserId, tenantId: otherTenantId };
		expect(
			await requestPairing(service, await requestTokens(service, session, crossed, getLogGuard()))
		).toEqual(REFUSAL);
		await pairSession(service, session, teamsUserId, getLogGuard(), { tenantId });
		await pairSession(service, other.session, other.teamsUserId, getLogGuard(), {
			tenantId: otherTenantId
		});

		expect(await fetchPairingCount(service.metricsUrl, 'openid_token_refused')).toBe(1);
		expect(listLogLines(service, 'pairing made').map((line) => line['tenantId'])).toEqual([
			tenantId,
			otherTenantId
		]);
	});

	// Microsoft's key set holds keys of one tenant alone beside those of every tenant, each with its
	// issuer.
	it('takes a key that Microsoft publishes for one tenant alone for the tokens of that tenant', async () => {
		const { service, registry } = await startService();
		const tenant = { ...makeTenantOf(homeserver()), tenantId: TENANT_WITH_ITS_OWN_KEY };
		await registry.add(tenant);
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());

		const ownKey = {
			teamsUserId,
			tenantId: TENANT_WITH_ITS_OWN_KEY,
			signedBy: 'microsoft_for_another_tenant' as const
		};
		const tokens = await requestTokens(service, session, ownKey, getLogGuard());

		expect((await requestPairing(service, tokens)).status).toBe(201);
	});

	it('asks a token in the tenant that registers the app to tell whether it is ready, and is not while Microsoft rejects its credentials', async () => {
		const databaseUrl = await createDatabase(inject('postgresAdminUrl'));
		const settings = makeRegistrySettings(databaseUrl);
		const service = await services().start(settings);
		await waitUntil(() => isLive(service.httpUrl), 'the service to be live', SERVICE_START_WAIT);

		await service.simulator.setClientRejected(true);
		expect(await isReady(service.httpUrl)).toBe(false);
		await service.simulator.setClientRejected(false);
		expect(await isReady(service.httpUrl)).toBe(true);

		const tokens = await service.simulator.listIssuedTokens();
		expect(tokens.map(({ tenantId }) => tenantId)).toEqual([settings['MICROSOFT_APP_TENANT_ID']]);
	});

	it("sends each activity notification with the app's token for its home tenant, and where the app has no presence they end as the app not installed, while the others go", async () => {
		const running = await startService();
		const { service, settings } = running;
		const without = await pairColleague(running);
		const served = await pairColleague(running);
		await service.simulator.setTenantsWithoutApp([without.tenantId]);

		await postPush(service, makeMessagePush(without.pushkey, makeMessage()));
		await postPush(service, makeMessagePush(served.pushkey, makeMessage()));

		await waitForSent(service, 1);
		expect(await service.simulator.listActivityNotifications()).toEqual([
			expect.objectContaining({ tenantId: served.tenantId, teamsUserId: served.teamsUserId })
		]);
		expect(await fetchActivityNotificationCount(service.metricsUrl, 'app_not_installed')).toBe(1);
		expect(listLogLines(service, 'teams app not installed')).toEqual([
			expect.objectContaining({
				pairingId: expect.stringMatching(PAIRING_ID),
				tenantId: without.tenantId
			})
		]);
		const tokens = await service.simulator.listIssuedTokens();
		expect(tokens.map(({ tenantId }) => tenantId)).toEqual([
			settings['MICROSOFT_APP_TENANT_ID'],
			served.tenantId
		]);
		for (const { token } of tokens) getLogGuard().addCanary(token);
		expect(await isReady(service.httpUrl)).toBe(true);
	});

	it("links each activity notification to the app's id in the home tenant's own app catalog where the registry holds one, and to the settings' for the others", async () => {
		const appId = randomUUID();
		const running = await startRegistryService(services(), homeserver(), {
			TEAMS_APP_CATALOG_ID: appId
		});
		const { service, registry } = running;
		const appIdInCatalog = randomUUID();
		const tenant = { ...makeTenantOf(homeserver()), teamsAppCatalogId: appIdInCatalog };

		// The Teams admin center shows ids in lowercase, and an admin may type one otherwise.
		const typed = { ...tenant, teamsAppCatalogId: appIdInCatalog.toUpperCase() };
		expect(await registry.add(typed)).toEqual(tenant);
		expect(await registry.list()).toEqual([{ ...tenant, addedAt: expect.any(String) }]);
		const { tenantId } = tenant;
		const withItsOwn = await pairInTenant(running, homeserver(), getLogGuard(), tenantId);
		const other = await pairColleague(running);

		await postPush(service, makeMessagePush(withItsOwn.pushkey, makeMessage()));
		await waitForSent(service, 1);
		await postPush(service, makeMessagePush(other.pushkey, makeMessage()));
		await waitForSent(service, 2);

		const received = await service.simulator.listActivityNotifications();
		expect(
			received.map(({ request, ...notification }) => ({
				tenantId: notification.tenantId,
				path: new URL(request.topic.webUrl).pathname
			}))
		).toEqual([
			{ tenantId, path: `/l/entity/${appIdInCatalog}/twake-chat` },
			{ tenantId: other.tenantId, path: `/l/entity/${appId}/twake-chat` }
		]);
	});

	it('takes one object id in two home tenants for two people: each gets their own activity notification of an event, and Microsoft no longer knowing one ends their pairing alone', async () => {
		const { service, registry } = await startService();
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());
		const other = await registerColleague(homeserver(), getLogGuard());
		const { tenantId } = await registry.add(makeTenantOf(homeserver()));
		const { tenantId: otherTenantId } = await registry.add(makeTenantOf(homeserver()));
		const pushkey = await pairSession(service, session, teamsUserId, getLogGuard(), { tenantId });
		const otherPushkey = await pairSession(service, other.session, teamsUserId, getLogGuard(), {
			tenantId: otherTenantId
		});

		const message = makeMessage();
		await postPush(service, makeMessagePush(pushkey, message));
		await postPush(service, makeMessagePush(otherPushkey, message));
		await waitForSent(service, 2);
		const received = await service.simulator.listActivityNotifications();
		expect(received.map((notification) => notification.tenantId)).toEqual([
			tenantId,
			otherTenantId
		]);
		expect(await service.simulator.listActivityFeed()).toHaveLength(2);

		await service.simulator.scriptFaults([{ kind: 'not_found' }]);
		await postPush(service, makeMessagePush(pushkey, makeMessage()));
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'failed')) === 1,
			'the activity notification to fail'
		);
		expect(await postPush(service, makeMessagePush(pushkey, makeMessage()))).toEqual(
			makeRejection(pushkey)
		);
		expect(await postPush(service, makeMessagePush(otherPushkey, makeMessage()))).toEqual(ACCEPTED);
		expect(listLogLines(service, 'pairing ended')).toEqual([expect.objectContaining({ tenantId })]);
	});

	it('erases with a home tenant its pairings, whose pushkeys the push gateway then rejects, and its waiting activity notifications, and leaves the others', async () => {
		const running = await startService();
		const { service, registry, databaseUrl } = running;
		const removed = await pairColleague(running);
		const kept = await pairColleague(running);
		// Microsoft not answering keeps them waiting.
		await service.simulator.setHealthy(false);
		await postPush(service, makeMessagePush(removed.pushkey, makeMessage()));
		await postPush(service, makeMessagePush(kept.pushkey, makeMessage()));

		expect(await registry.remove(removed.tenantId)).toEqual({
			tenantId: removed.tenantId,
			erased: { pairings: 1, waitingActivityNotifications: 1 }
		});

		expect(await postPush(service, makeMessagePush(removed.pushkey, makeMessage()))).toEqual(
			makeRejection(removed.pushkey)
		);
		await service.simulator.setHealthy(true);
		await waitForSent(service, 1);
		expect(await service.simulator.listAttempts()).toEqual([
			expect.objectContaining({ tenantId: kept.tenantId, teamsUserId: kept.teamsUserId })
		]);
		const dump = await dumpDatabase(databaseUrl);
		const idsOf = ({ tenantId, teamsUserId }: PairedColleague): readonly string[] => [
			tenantId,
			teamsUserId
		];
		expect(idsOf(removed).filter((id) => dump.includes(id))).toEqual([]);
		expect(idsOf(kept).filter((id) => dump.includes(id))).toEqual(idsOf(kept));
	});

	it('stores nothing for a home tenant whose removal ends while a request waits for it: the push gateway rejects the pushkey, and the pairing is refused', async () => {
		const running = await startService();
		const { service, registry, databaseUrl } = running;
		const { session, teamsUserId, tenantId, pushkey } = await pairColleague(running);

		const pushed = await removeTenantDuring(databaseUrl, tenantId, () =>
			postPush(service, makeMessagePush(pushkey, makeMessage()))
		);
		expect(pushed).toEqual(makeRejection(pushkey));

		await registry.add({ ...makeTenantOf(homeserver()), tenantId });
		const tokens = await requestTokens(service, session, { teamsUserId, tenantId }, getLogGuard());
		const asked = await removeTenantDuring(databaseUrl, tenantId, () =>
			requestPairing(service, tokens)
		);
		expect(asked).toEqual(REFUSAL);

		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(0);
		expect(await fetchPairingCount(service.metricsUrl, 'made')).toBe(1);
	});

	it('takes what a build before it stored as of the home tenant that the settings name, and once they name none, rejects every pushkey until the registry holds the home tenant of the pairings made since', async () => {
		const databaseUrl = await createDatabase(inject('postgresAdminUrl'));
		await migrateUpTo(
			databaseUrl,
			'0005_activity_notification_retries',
			NOTIFICATION_SERVICE_MIGRATIONS
		);
		const older = {
			pushkey: getLogGuard().makeCanary(),
			teamsUserId: getLogGuard().addCanary(randomUUID())
		};
		const matrixUserId = `@older-colleague:${SERVER_NAME}`;
		await saveOlderPairing(databaseUrl, { ...older, matrixUserId, ...makeMessage() });
		const tenant = makeTenantOf(homeserver());
		const { tenantId } = tenant;

		const before = await startReadyService(services(), homeserver(), {
			DATABASE_URL: databaseUrl,
			HOME_TENANT_ID: tenantId
		});
		expect(await postPush(before, makeMessagePush(older.pushkey, makeMessage()))).toEqual(ACCEPTED);
		await waitForSent(before, 2);
		const recipient = { tenantId, teamsUserId: older.teamsUserId };
		expect(await before.simulator.listAttempts()).toEqual([
			expect.objectContaining(recipient),
			expect.objectContaining(recipient)
		]);
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());
		const pushkey = await pairSession(before, session, teamsUserId, getLogGuard(), { tenantId });
		expect(await before.process.stop()).toBe(0);

		const settings = makeRegistrySettings(databaseUrl);
		const after = await startReadyService(services(), homeserver(), settings);
		expect(await postPush(after, makeMessagePush(pushkey, makeMessage()))).toEqual(
			makeRejection(pushkey)
		);
		await new TenantRegistryCommands(settings).add(tenant);
		expect(await postPush(after, makeMessagePush(pushkey, makeMessage()))).toEqual(ACCEPTED);
		await waitForSent(after, 1);
		expect(await postPush(after, makeMessagePush(older.pushkey, makeMessage()))).toEqual(
			makeRejection(older.pushkey)
		);
	});
});

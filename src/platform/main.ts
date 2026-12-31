import * as Sentry from '@sentry/node';
import { fileURLToPath } from 'node:url';

import { registerCredentialEnds, watchCredentialEnds } from '../infra/credential-ends.js';
import { makeSecretBox } from '../infra/crypto.js';
import { connectDatabase, migrateUnderLock, type MigrationHistory } from '../infra/db.js';
import { summarizeError } from '../infra/errors.js';
import { makeHttpServer, makeReadinessCheck, makeServer, type Probes } from '../infra/http.js';
import { installShutdown } from '../infra/lifecycle.js';
import { makeLogger, PLATFORM_SERVICE_NAME, type Logger } from '../infra/logger.js';
import { registerMetricsRoute, registerProbesGauge, registerReadGauge } from '../infra/metrics.js';
import { registerAdminApi } from './api.js';
import { registerApplications } from './applications/index.js';
import type { BridgeRunnerDeps } from './bridges/creation.js';
import { followHomeserverPattern } from './bridges/homeserver-url.js';
import { changeSealingKey } from './bridges/key-change.js';
import { makeLinkPeriodsCopy } from './bridges/link-periods.js';
import { makeBridgeLocks } from './bridges/locks.js';
import { renderPlatformMetrics } from './bridges/metrics.js';
import { makeToldTenants } from './connections/readiness.js';
import { makeBridgeProcesses } from './bridges/processes.js';
import { fetchInterruptedBridgeWork, resumeBridgeWorkAndForget } from './bridges/resume.js';
import { makeBridgeStarts } from './bridges/starts.js';
import {
	BRIDGE_VIEW_STATES,
	computeBridgeState,
	computeBridgeStateCounts
} from './bridges/states.js';
import { listBridges, listBridgesIn } from './bridges/store.js';
import { loadPlatformConfig, type PlatformConfig } from './config.js';
import { makeExpectedPeopleErasure } from './connections/erasure.js';
import type { ConnectionDeps } from './connections/flow.js';
import { endInterruptedSetups, SetupRuns } from './connections/setup-run.js';
import { makeConnectionMicrosoft, makeSignInRedirectUri } from './connections/microsoft.js';
import { makeTenantSetupMicrosoft } from './connections/setup-microsoft.js';
import { registerConnectionRoutes } from './connections/routes.js';
import { makeConsoleRoutes } from './console/index.js';
import { makeConsolePlatform } from './console/platform.js';
import { listCredentialEnds } from './credentials.js';
import { makeDirectory } from './directory/directory.js';
import { makeLdapRest } from './directory/ldap-rest.js';
import { makePlatformMetrics } from './metrics.js';
import { makeControlPlaneApi } from './organizations/control-plane.js';
import { makeOrganizationRegistrar } from './organizations/registrar.js';
import { registerBridgeProxy, registerPublicRoutes } from './proxy.js';
import { makeTraceErasure } from './trace/erasure.js';

const READINESS_TIMEOUT_MS = 3_000;
const SENTRY_FLUSH_TIMEOUT_MS = 2_000;
// How long a stop of the platform waits for the setups that run to end, within its own deadline.
const SETUPS_STOP_WAIT_MS = 10_000;

// The platform's migrations, apart from the bridge's and the notification service's.
const MIGRATION_HISTORY: MigrationHistory = {
	folder: fileURLToPath(new URL('../../drizzle-platform', import.meta.url)),
	table: '__drizzle_migrations_platform'
};

async function start(config: PlatformConfig, logger: Logger): Promise<void> {
	const database = connectDatabase(config.databaseUrl);
	await migrateUnderLock(database, MIGRATION_HISTORY);
	const secretBox = makeSecretBox(config.secretKey);
	if (config.previousSecretKey !== null) {
		const boxes = { previous: makeSecretBox(config.previousSecretKey), current: secretBox };
		await changeSealingKey(database, boxes, logger);
	}
	await followHomeserverPattern(database, config.organizationPatterns.homeserverUrl, logger);
	const metrics = makePlatformMetrics();
	const credentialEnds = listCredentialEnds(config);
	registerCredentialEnds(metrics.registry, credentialEnds);
	const processes = makeBridgeProcesses({
		command: config.bridgeCommand,
		logger,
		metrics,
		portRange: config.bridgePorts,
		liveCheckMs: config.bridgeLiveCheckMs,
		startTimeoutMs: config.bridgeReadyTimeoutMs
	});
	registerReadGauge(metrics.registry, {
		name: 'teams_connect_platform_bridges',
		help: `Bridges, by state (${BRIDGE_VIEW_STATES.join(', ')}), read at each scrape`,
		labelNames: ['state'],
		read: async () => {
			const states = (await listBridges(database)).map((bridge) =>
				computeBridgeState(bridge.state, processes.getStatus(bridge.id))
			);
			return computeBridgeStateCounts(states).map(({ state, count }) => ({
				labels: { state },
				value: count
			}));
		},
		logger
	});
	const controlPlane = makeControlPlaneApi(config.controlPlane);
	const deps: BridgeRunnerDeps = {
		config,
		database,
		secretBox,
		processes,
		locks: makeBridgeLocks(),
		told: makeToldTenants(),
		registrar: makeOrganizationRegistrar({
			controlPlane,
			updateTimeoutMs: config.controlPlaneUpdateTimeoutMs
		}),
		logger
	};

	// Made once, whether the console runs or not: one directory has one cache, so that calls that come
	// together ask it once, and the reads and changes of the platform have one set of patterns.
	const workplaceDirectory =
		config.ldapRest === null
			? null
			: makeDirectory({
					ldapRest: makeLdapRest(config.ldapRest),
					cacheMs: config.ldapRest.cacheMs
				});

	// What a tenant connection needs besides a bridge's: Microsoft's pages and Graph, reached with
	// the platform's app registration.
	const connectionDeps: ConnectionDeps = {
		...deps,
		microsoft: makeConnectionMicrosoft(config, logger),
		setup:
			config.onboarding === null
				? null
				: makeTenantSetupMicrosoft({
						client: config.onboarding,
						authorityUrl: config.microsoft.authorityUrl,
						graphUrl: config.microsoft.graphUrl,
						redirectUri: makeSignInRedirectUri(config.publicUrl),
						logger
					}),
		setupRuns: new SetupRuns(),
		directory: workplaceDirectory
	};

	const linkPeriodsCopy = makeLinkPeriodsCopy(deps);
	const traceErasure = makeTraceErasure({ database, logger });
	const expectedPeopleErasure = makeExpectedPeopleErasure({ database, logger });
	const bridgeStarts = makeBridgeStarts(deps);

	const platform = makeConsolePlatform({
		bridges: deps,
		controlPlane,
		patterns: config.organizationPatterns
	});

	// The setups that the last stop interrupted end `incomplete`, with the steps they did, before a tenant
	// admin reads their page again.
	await endInterruptedSetups(connectionDeps);

	// Read before a call can ask for work of its own, which this must not take for work that a stop
	// interrupted.
	const interruptedWork = await fetchInterruptedBridgeWork(database);

	let shuttingDown = false;
	// The probes are on the internal listener, which listens first: ready means the public one
	// accepts connections too, or a deployment would send people to a port nobody listens on yet.
	let publicListening = false;
	const probes: Probes = {
		isLive: () => true,
		checkReadiness: makeReadinessCheck(
			{
				database: () => database.isAnswering(),
				publicListener: () => Promise.resolve(publicListening)
			},
			() => shuttingDown,
			READINESS_TIMEOUT_MS
		)
	};
	const internal = makeHttpServer(probes);
	registerProbesGauge(metrics.registry, probes, logger);
	registerAdminApi(internal, deps);
	registerApplications(internal, {
		logger,
		platform,
		workplaceDirectory,
		tokens: config.applications
	});
	registerBridgeProxy(internal, processes);
	registerMetricsRoute(internal, metrics.registry, async () => {
		// Without the database, the bridges that have a process show all the same.
		const running = await listBridgesIn(database, 'running').catch(() => []);
		return renderPlatformMetrics(
			metrics,
			processes,
			running.map(({ id }) => id)
		);
	});
	await internal.listen({ host: config.httpHost, port: config.internalPort });
	// Browsers and Graph reach it apart from the internal listener: no probe answers there either.
	const publicServer = makeServer();
	registerPublicRoutes(
		publicServer,
		processes,
		logger,
		config.console === null
			? null
			: await makeConsoleRoutes({
					config: config.console,
					publicUrl: config.publicUrl,
					database,
					logger,
					platform,
					workplaceDirectory
				}),
		{ simulatesTeams: config.bridgeSettings['TEAMS_ADAPTER'] === 'simulator' }
	);
	registerConnectionRoutes(publicServer, connectionDeps);
	await publicServer.listen({ host: config.httpHost, port: config.publicPort });
	publicListening = true;

	// The platform is ready: from here to its shutdown nothing waits, since a SIGTERM in between
	// would end it without one.
	bridgeStarts.start();
	// The creations and the deletions that the platform's last stop interrupted go on, each on its own.
	resumeBridgeWorkAndForget(deps, interruptedWork);
	// It reads the bridges' databases, whether their processes run yet or not.
	linkPeriodsCopy.start();
	traceErasure.start();
	expectedPeopleErasure.start();
	watchCredentialEnds(logger, credentialEnds);

	installShutdown({
		service: 'platform',
		logger,
		deadlineMs: config.shutdownDeadlineMs,
		onStart: () => {
			shuttingDown = true;
		},
		steps: [
			// The setups end before the database does: each deletes the onboarding app it holds the token
			// for, and records where it stopped.
			{ name: 'setups', run: () => connectionDeps.setupRuns.stopAll(SETUPS_STOP_WAIT_MS) },
			{
				name: 'workers',
				run: async () => {
					await Promise.all([
						bridgeStarts.stop(),
						linkPeriodsCopy.stop(),
						traceErasure.stop(),
						expectedPeopleErasure.stop()
					]);
				}
			},
			{ name: 'bridges', run: () => processes.stopAll() },
			{
				name: 'http',
				run: async () => {
					await Promise.all([internal.close(), publicServer.close()]);
				}
			},
			{ name: 'database', run: () => database.close() },
			{
				name: 'sentry',
				run: async () => {
					await Sentry.close(SENTRY_FLUSH_TIMEOUT_MS);
				}
			}
		]
	});
	logger.info(
		{ internalPort: config.internalPort, publicPort: config.publicPort },
		'platform started'
	);
}

const loaded = loadPlatformConfig(process.env);
if (loaded.ok) {
	const logger = makeLogger(PLATFORM_SERVICE_NAME, loaded.value.logLevel);
	try {
		await start(loaded.value, logger);
	} catch (error: unknown) {
		logger.fatal({ error: summarizeError(error) }, 'platform failed to start');
		Sentry.captureException(error);
		await Sentry.close(SENTRY_FLUSH_TIMEOUT_MS);
		process.exit(1);
	}
} else {
	makeLogger(PLATFORM_SERVICE_NAME, 'info').fatal(
		{ invalidSettings: loaded.invalid },
		'invalid environment'
	);
	process.exitCode = 1;
}

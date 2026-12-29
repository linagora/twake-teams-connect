import * as Sentry from '@sentry/node';
import { fileURLToPath } from 'node:url';

import {
	registerCredentialEnds,
	watchCredentialEnds,
	type CredentialEnd
} from '../infra/credential-ends.js';
import { connectDatabase, migrateUnderLock, type MigrationHistory } from '../infra/db.js';
import { summarizeError } from '../infra/errors.js';
import { makeHttpServer, makeReadinessCheck, type Probes } from '../infra/http.js';
import { installShutdown, type ShutdownStep } from '../infra/lifecycle.js';
import { makeLogger, NOTIFICATION_SERVICE_NAME, type Logger } from '../infra/logger.js';
import { makeMetricsServer, registerProbesGauge } from '../infra/metrics.js';
import { loadNotificationServiceConfig, type NotificationServiceConfig } from './config.js';
import { makeTeamsAppHealthCheck } from './health.js';
import { makeNotificationServiceMetrics } from './metrics.js';
import { registerPushGateway } from './modules/activity-notifications/push-gateway.js';
import { makeActivityNotificationWorker } from './modules/activity-notifications/worker.js';
import { registerHomeserverLookupRoute } from './modules/homeserver-lookup/route.js';
import { registerPairingRoutes } from './modules/pairing/route.js';
import { makeTenantRegistry } from './modules/tenant-registry/registry.js';
import { makeTeamsAppGraphAdapter } from './product/graph.js';
import type { TeamsAppAdapter } from './product/port.js';
import {
	makeTeamsAppSimulatorAdapter,
	makeTeamsAppSimulatorServer,
	SimulatedMicrosoftForTeamsApp
} from './product/simulator.js';
import { makePurge } from './purge.js';

const READINESS_TIMEOUT_MS = 3_000;
const SENTRY_FLUSH_TIMEOUT_MS = 2_000;

// The service's migrations, apart from the bridge's in folder and table, so that both migrate whole
// in a database they share (docs/decisions.md, 2026-12-16).
const MIGRATION_HISTORY: MigrationHistory = {
	folder: fileURLToPath(new URL('../../drizzle-notification-service', import.meta.url)),
	table: '__drizzle_migrations_notification_service'
};

async function start(config: NotificationServiceConfig, logger: Logger): Promise<void> {
	const database = connectDatabase(config.databaseUrl);
	await migrateUnderLock(database, MIGRATION_HISTORY);
	const metrics = makeNotificationServiceMetrics();
	const credentialEnds = listCredentialEnds(config);
	registerCredentialEnds(metrics.registry, credentialEnds);
	const product = makeProductSide(config, logger);
	const registry = makeTenantRegistry(database, config.homeTenant);
	const activityNotificationWorker = makeActivityNotificationWorker({
		database,
		adapter: product.adapter,
		registry,
		tab: config.tab,
		outcomes: metrics.activityNotificationOutcomes,
		pairingEnds: metrics.pairingEnds,
		retries: metrics.teamsRetries,
		rateLimited: metrics.teamsRateLimited,
		logger,
		stuckAfterMs: config.workerStuckMs,
		maxAgeMs: config.activityNotificationMaxAgeMs
	});
	const purge = makePurge({
		database,
		registry,
		pairingEnds: metrics.pairingEnds,
		logger,
		activityNotificationRetentionMs: config.activityNotificationRetentionMs,
		pairingMaxIdleMs: config.pairingMaxIdleMs,
		stuckAfterMs: config.workerStuckMs
	});

	let shuttingDown = false;
	const probes: Probes = {
		isLive: () => !activityNotificationWorker.isStuck() && !purge.isStuck(),
		checkReadiness: makeReadinessCheck(
			{
				database: () => database.isAnswering(),
				teams: makeTeamsAppHealthCheck(product.adapter, logger)
			},
			() => shuttingDown,
			READINESS_TIMEOUT_MS
		)
	};
	const app = makeHttpServer(probes);
	registerProbesGauge(metrics.registry, probes, logger);
	registerPairingRoutes(app, {
		database,
		adapter: product.adapter,
		registry,
		twakeChatOrigin: config.twakeChatOrigin,
		pushGatewayUrl: config.pushGatewayUrl,
		pairingOutcomes: metrics.pairingOutcomes,
		pairingEnds: metrics.pairingEnds,
		logger
	});
	// The tab of a deployment that serves one organization knows its homeserver from its own settings.
	if (config.homeTenant === null) {
		registerHomeserverLookupRoute(app, {
			database,
			adapter: product.adapter,
			registry,
			twakeChatOrigin: config.twakeChatOrigin,
			lookupOutcomes: metrics.lookupOutcomes,
			logger
		});
	}
	registerPushGateway(app, {
		database,
		registry,
		pushOutcomes: metrics.pushOutcomes,
		logger,
		onStored: () => activityNotificationWorker.wake()
	});
	const metricsServer = makeMetricsServer(metrics.registry);

	await metricsServer.listen({ host: config.httpHost, port: config.metricsPort });
	await product.start();
	await app.listen({ host: config.httpHost, port: config.httpPort });
	activityNotificationWorker.start();
	purge.start();
	watchCredentialEnds(logger, credentialEnds);
	if (credentialEnds.length === 0 && config.teamsAdapter === 'graph') {
		logger.warn(
			{ setting: 'MICROSOFT_CLIENT_SECRET_ENDS_ON' },
			'nothing will warn before the client secret ends'
		);
	}
	installShutdown({
		service: 'notification service',
		logger,
		deadlineMs: config.shutdownDeadlineMs,
		onStart: () => {
			shuttingDown = true;
		},
		steps: [
			{ name: 'activity notifications', run: () => activityNotificationWorker.stop() },
			{ name: 'purge', run: () => purge.stop() },
			{ name: 'http', run: async () => await app.close() },
			...product.shutdownSteps,
			{ name: 'metrics', run: async () => await metricsServer.close() },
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
		{ httpPort: config.httpPort, metricsPort: config.metricsPort },
		'notification service started'
	);
}

function listCredentialEnds({
	clientSecretEndsAt: endsAt
}: NotificationServiceConfig): readonly CredentialEnd[] {
	return endsAt === null ? [] : [{ credential: 'client_secret', endsAt }];
}

// What plays Microsoft for the Teams app: its adapter, and what starts and stops with the service,
// the simulator's control surface.
interface ProductSide {
	readonly adapter: TeamsAppAdapter;
	start(): Promise<void>;
	readonly shutdownSteps: readonly ShutdownStep[];
}

function makeProductSide(config: NotificationServiceConfig, logger: Logger): ProductSide {
	switch (config.teamsAdapter) {
		case 'graph':
			return {
				adapter: makeTeamsAppGraphAdapter({
					client: config.microsoft,
					appTenantId: config.appTenantId,
					logger
				}),
				start: () => Promise.resolve(),
				shutdownSteps: []
			};
		case 'simulator':
			return makeSimulator(config, logger);
	}
}

// The simulator lives in the service's process; only its control surface has a port of its own,
// where the adapter reads the simulator's key set.
function makeSimulator(config: NotificationServiceConfig, logger: Logger): ProductSide {
	const microsoft = new SimulatedMicrosoftForTeamsApp(config.microsoft, config.appTenantId);
	const server = makeTeamsAppSimulatorServer(microsoft);
	return {
		adapter: makeTeamsAppSimulatorAdapter({
			microsoft,
			client: config.microsoft,
			appTenantId: config.appTenantId,
			controlSurfaceUrl: makeLocalUrl(config.httpHost, config.simulatorPort),
			logger
		}),
		start: async () => {
			await server.listen({ host: config.httpHost, port: config.simulatorPort });
		},
		shutdownSteps: [{ name: 'simulator', run: async () => await server.close() }]
	};
}

// The URL at which the service reaches a server of its own: one that listens on every address
// answers on loopback.
function makeLocalUrl(host: string, port: number): string {
	const local = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
	return `http://${local.includes(':') ? `[${local}]` : local}:${port}`;
}

const loaded = loadNotificationServiceConfig(process.env);
if (loaded.ok) {
	const logger = makeLogger(NOTIFICATION_SERVICE_NAME, loaded.value.logLevel);
	try {
		await start(loaded.value, logger);
	} catch (error: unknown) {
		logger.fatal({ error: summarizeError(error) }, 'notification service failed to start');
		Sentry.captureException(error);
		await Sentry.close(SENTRY_FLUSH_TIMEOUT_MS);
		process.exit(1);
	}
} else {
	makeLogger(NOTIFICATION_SERVICE_NAME, 'info').fatal(
		{ invalidSettings: loaded.invalid },
		'invalid environment'
	);
	process.exitCode = 1;
}

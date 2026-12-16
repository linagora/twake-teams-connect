import * as Sentry from '@sentry/node';
import { fileURLToPath } from 'node:url';

import { connectDatabase, migrateUnderLock, type MigrationHistory } from '../infra/db.js';
import { summarizeError } from '../infra/errors.js';
import { makeHttpServer, makeReadinessCheck } from '../infra/http.js';
import { installShutdown, type ShutdownStep } from '../infra/lifecycle.js';
import { makeLogger, NOTIFICATION_SERVICE_NAME, type Logger } from '../infra/logger.js';
import { makeMetricsServer, makeRegistry } from '../infra/metrics.js';
import { loadNotificationServiceConfig, type NotificationServiceConfig } from './config.js';
import { makeTeamsAppHealthCheck } from './health.js';
import { makeTeamsAppGraphAdapter } from './product/graph.js';
import type { TeamsAppAdapter } from './product/port.js';
import {
	makeTeamsAppSimulatorAdapter,
	makeTeamsAppSimulatorServer,
	SimulatedMicrosoftForTeamsApp
} from './product/simulator.js';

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
	const registry = makeRegistry();
	const product = makeProductSide(config, logger);

	let shuttingDown = false;
	const app = makeHttpServer({
		// No worker runs before the sends of activity notifications (#193).
		isLive: () => true,
		checkReadiness: makeReadinessCheck(
			{
				database: () => database.isAnswering(),
				teams: makeTeamsAppHealthCheck(product.adapter, logger)
			},
			() => shuttingDown,
			READINESS_TIMEOUT_MS
		)
	});
	const metricsServer = makeMetricsServer(registry);

	await metricsServer.listen({ host: config.httpHost, port: config.metricsPort });
	await product.start();
	await app.listen({ host: config.httpHost, port: config.httpPort });
	installShutdown({
		service: 'notification service',
		logger,
		deadlineMs: config.shutdownDeadlineMs,
		onStart: () => {
			shuttingDown = true;
		},
		steps: [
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
					homeTenantId: config.homeTenantId,
					logger
				}),
				start: () => Promise.resolve(),
				shutdownSteps: []
			};
		case 'simulator':
			return makeSimulator(config);
	}
}

// The simulator lives in the service's process; only its control surface has a port of its own.
function makeSimulator(config: NotificationServiceConfig): ProductSide {
	const microsoft = new SimulatedMicrosoftForTeamsApp(config.microsoft);
	const server = makeTeamsAppSimulatorServer(microsoft);
	return {
		adapter: makeTeamsAppSimulatorAdapter({
			microsoft,
			client: config.microsoft,
			homeTenantId: config.homeTenantId
		}),
		start: async () => {
			await server.listen({ host: config.httpHost, port: config.simulatorPort });
		},
		shutdownSteps: [{ name: 'simulator', run: async () => await server.close() }]
	};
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

import * as Sentry from '@sentry/node';
import type { FastifyInstance } from 'fastify';

import { listTenants, loadConfig, type Config } from './config.js';
import { makeHomeserverGateway } from './homeserver/gateway.js';
import { makeHomeserverOutboxRelay } from './homeserver/outbox.js';
import { registerTransactionRoutes } from './homeserver/transactions.js';
import { makeSecretBox } from './infra/crypto.js';
import { connectDatabase, migrateUnderLock } from './infra/db.js';
import { summarizeError } from './infra/errors.js';
import { makeHttpServer, makeReadinessCheck } from './infra/http.js';
import { installShutdown } from './infra/lifecycle.js';
import { makeLogger, type Logger } from './infra/logger.js';
import { makeMetrics, makeMetricsServer } from './infra/metrics.js';
import { makeBotEventHandler } from './modules/bot/handlers.js';
import { GhostDirectory } from './modules/bridging/ghosts.js';
import { makeNotificationUrls, registerNotificationRoutes } from './modules/inbox/endpoint.js';
import { makeInboxWorker } from './modules/inbox/worker.js';
import { makeAllowlist } from './modules/link/allowlist.js';
import { makeLinkCommands } from './modules/link/commands.js';
import { makeRedirectUri, registerSignInRoutes } from './modules/link/sign-in.js';
import { deleteEndedSubscriptions } from './modules/subscription/calls.js';
import { makeSubscriptionManager } from './modules/subscription/manager.js';
import type { TeamsAdapter } from './product/port.js';
import { makeSimulatorAdapter } from './product/simulator/adapter.js';
import { SimulatedChats } from './product/simulator/chats.js';
import { SimulatedGraph } from './product/simulator/graph.js';
import { SimulatedMicrosoft } from './product/simulator/microsoft.js';
import { makeSimulatorServer } from './product/simulator/server.js';

const READINESS_TIMEOUT_MS = 3_000;
const SENTRY_FLUSH_TIMEOUT_MS = 2_000;

async function start(config: Config, logger: Logger): Promise<void> {
	const database = connectDatabase(config.databaseUrl);
	await migrateUnderLock(database);
	const metrics = makeMetrics();
	const gateway = makeHomeserverGateway(config);
	const stuckAfterMs = config.workerStuckMs;
	const relay = makeHomeserverOutboxRelay({ database, gateway, logger, metrics, stuckAfterMs });
	const allowlist = makeAllowlist(config.tenants, config.allowlist);
	const simulator = makeSimulator(config);
	const secretBox = makeSecretBox(config.tokenEncryptionKey);
	const subscriptionCalls = { adapter: simulator.adapter, secretBox, logger, metrics };
	const subscriptionManager = makeSubscriptionManager({
		...subscriptionCalls,
		database,
		settings: config.subscriptions,
		urls: makeNotificationUrls(config.publicUrl),
		stuckAfterMs,
		findTenantName: (tenantId) => allowlist.findTenant(tenantId)?.name ?? tenantId,
		onNoticeQueued: () => relay.wake()
	});
	const inboxWorker = makeInboxWorker({
		...subscriptionCalls,
		database,
		gateway,
		ghosts: new GhostDirectory(gateway, {
			localpartPrefix: config.ghostLocalpartPrefix,
			homeserverName: config.homeserverName
		}),
		stuckAfterMs
	});
	// A homeserver transaction or a link may leave calls for both workers.
	const wakeWorkers = (): void => {
		relay.wake();
		subscriptionManager.wake();
	};

	let shuttingDown = false;
	const app = makeHttpServer({
		isLive: () => !relay.isStuck() && !subscriptionManager.isStuck() && !inboxWorker.isStuck(),
		checkReadiness: makeReadinessCheck(
			{
				database: () => database.isAnswering(),
				homeserver: () => gateway.isTokenAccepted(),
				teams: () => simulator.adapter.isHealthy()
			},
			() => shuttingDown,
			READINESS_TIMEOUT_MS
		)
	});
	registerSignInRoutes(app, {
		database,
		adapter: simulator.adapter,
		allowlist,
		secretBox,
		logger,
		publicUrl: config.publicUrl,
		twakeChatUrl: config.twakeChatUrl,
		signInTimeoutMs: config.signInTimeoutMs,
		onLinked: wakeWorkers
	});
	registerTransactionRoutes(app, {
		database,
		hsToken: config.hsToken,
		logger,
		metrics,
		isBridgeUser: (userId) => gateway.isBridgeUser(userId),
		handlers: [
			makeBotEventHandler({
				botUserId: gateway.botUserId,
				homeserverName: config.homeserverName,
				linkCommands: makeLinkCommands({
					allowlist,
					publicUrl: config.publicUrl,
					deleteEndedSubscriptions: (ended) => deleteEndedSubscriptions(subscriptionCalls, ended)
				})
			})
		],
		onApplied: wakeWorkers
	});
	registerNotificationRoutes(app, {
		database,
		secretBox,
		logger,
		metrics,
		onStored: (kind) => {
			if (kind === 'lifecycle') subscriptionManager.wake();
			else inboxWorker.wake();
		}
	});
	const metricsServer = makeMetricsServer(metrics.registry);

	await metricsServer.listen({ host: config.httpHost, port: config.metricsPort });
	await simulator.server.listen({ host: config.httpHost, port: config.simulator.port });
	await app.listen({ host: config.httpHost, port: config.httpPort });
	relay.start();
	subscriptionManager.start();
	inboxWorker.start();
	installShutdown({
		logger,
		deadlineMs: config.shutdownDeadlineMs,
		onStart: () => {
			shuttingDown = true;
		},
		steps: [
			{ name: 'homeserver outbox', run: () => relay.stop() },
			{ name: 'subscription manager', run: () => subscriptionManager.stop() },
			{ name: 'inbox worker', run: () => inboxWorker.stop() },
			{ name: 'http', run: async () => await app.close() },
			{ name: 'simulator', run: async () => await simulator.server.close() },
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
	logger.info({ httpPort: config.httpPort, metricsPort: config.metricsPort }, 'bridge started');
}

interface Simulator {
	readonly adapter: TeamsAdapter;
	readonly server: FastifyInstance;
}

// The simulator plays the declared tenants, which know the bridge as their app registration. It
// lives in the bridge's process; only its pages and control surface have a port of their own.
function makeSimulator(config: Config): Simulator {
	const microsoft = new SimulatedMicrosoft(
		{ ...config.microsoft, redirectUri: makeRedirectUri(config.publicUrl) },
		listTenants(config.tenants)
	);
	const graph = new SimulatedGraph(microsoft);
	const chats = new SimulatedChats(microsoft, graph);
	return {
		adapter: makeSimulatorAdapter({
			microsoft,
			graph,
			chats,
			publicUrl: config.simulator.publicUrl,
			client: config.microsoft
		}),
		server: makeSimulatorServer(microsoft, graph, chats)
	};
}

const loaded = loadConfig(process.env);
if (loaded.ok) {
	const logger = makeLogger(loaded.value.logLevel);
	try {
		await start(loaded.value, logger);
	} catch (error: unknown) {
		logger.fatal({ error: summarizeError(error) }, 'bridge failed to start');
		Sentry.captureException(error);
		await Sentry.close(SENTRY_FLUSH_TIMEOUT_MS);
		process.exit(1);
	}
} else {
	makeLogger('info').fatal({ invalidSettings: loaded.invalid }, 'invalid environment');
	process.exitCode = 1;
}

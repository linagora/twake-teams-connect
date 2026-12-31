import * as Sentry from '@sentry/node';
import { fileURLToPath } from 'node:url';

import { isCertificateClient, listTenants, loadConfig, type Config } from './config.js';
import { makeHomeserverGateway } from './homeserver/gateway.js';
import { makeHomeserverOutboxRelay } from './homeserver/outbox.js';
import { registerTransactionRoutes } from './homeserver/transactions.js';
import { makeSecretBox } from './infra/crypto.js';
import { connectDatabase, migrateUnderLock, type MigrationHistory } from './infra/db.js';
import { summarizeError } from './infra/errors.js';
import { isPortInUse, PORT_IN_USE_EXIT_CODE } from './infra/exit-codes.js';
import { makeHttpServer, makeReadinessCheck } from './infra/http.js';
import { installShutdown, type ShutdownStep } from './infra/lifecycle.js';
import { BRIDGE_SERVICE_NAME, makeLogger, type Logger } from './infra/logger.js';
import { makeMetrics, makeMetricsServer, registerReadGauge } from './infra/metrics.js';
import { makeAddRequestWorker } from './modules/add-requests/worker.js';
import { makeBotEventHandler, makeRemovedBotEventHandler } from './modules/bot/handlers.js';
import { BridgeBotRooms } from './modules/bridging/bot-rooms.js';
import { ChatLinkMemory } from './modules/bridging/chat-link-memory.js';
import { InternalUserRooms } from './modules/bridging/internal-user-rooms.js';
import { makeGhostInviteHandler } from './modules/bridging/ghost-invites.js';
import { makePortalRoomEncryptionHandler } from './modules/bridging/portal-room-encryption.js';
import { makeCatchUpWorker } from './modules/catch-up/worker.js';
import { GhostDirectory } from './modules/bridging/ghosts.js';
import { makeDirectChatCheckWorker } from './modules/bot/direct-chat-checks.js';
import {
	endOffersAndNoticesTheAllowlistNoLongerNames,
	makeFirstMessageWorker
} from './modules/bot/first-messages.js';
import { makeReopeningWorker } from './modules/chat-reopenings/worker.js';
import { makeChatRequestWorker } from './modules/chat-request/worker.js';
import { registerFileUrlRoutes } from './modules/file-urls/endpoint.js';
import { makeFileUrlHandler } from './modules/file-urls/handlers.js';
import { makeFileUrlPurge } from './modules/file-urls/purge.js';
import { makeNotificationUrls, registerNotificationRoutes } from './modules/inbox/endpoint.js';
import { makeInboxWorker } from './modules/inbox/worker.js';
import { forgetLanguagesTheAllowlistNoLongerNames } from './modules/language/forget.js';
import { makeNoticeLanguages } from './modules/language/notice-languages.js';
import { makeTwakeChatSource } from './modules/language/twake-chat.js';
import { makeLinkAddressWorker } from './modules/link/addresses.js';
import { endLinksTheAllowlistNoLongerAllows } from './modules/link/allowlist-ends.js';
import { makeAllowlist } from './modules/link/allowlist.js';
import { makeLinkBreakingAdapter } from './modules/link/breaking-adapter.js';
import { makeLinkCommands } from './modules/link/commands.js';
import { fetchLinkCounts } from './modules/link/counts.js';
import { makeRedirectUri, registerSignInRoutes } from './modules/link/sign-in.js';
import { ensureKeyOpensLinks } from './modules/link/token-key.js';
import { makeMemberChangeHandler } from './modules/member-changes/handlers.js';
import { makeMemberChangeWorker } from './modules/member-changes/worker.js';
import { queueBridgeRemoval } from './modules/removal/bridge-removal.js';
import { makeMessageIdPurge } from './modules/retention/purge.js';
import { makeRoomReviewWorker } from './modules/room-reviews/worker.js';
import { deleteEndedSubscriptions, type EndedSubscription } from './modules/subscription/calls.js';
import { makeSendQueueHandler } from './modules/send-queue/handlers.js';
import {
	countWaitingMessages,
	makeSendQueueWorker,
	settleInterruptedSends
} from './modules/send-queue/worker.js';
import { requestCatchUpsAfterLongStop } from './modules/subscription/long-stop.js';
import { makeSubscriptionManager } from './modules/subscription/manager.js';
import { makeGraphAdapter } from './product/graph/adapter.js';
import type { TeamsAdapter } from './product/port.js';
import { makeSimulatorAdapter } from './product/simulator/adapter.js';
import { SimulatedChats } from './product/simulator/chats.js';
import { SimulatedGraph } from './product/simulator/graph.js';
import { SimulatedMicrosoft } from './product/simulator/microsoft.js';
import { makeSimulatorServer } from './product/simulator/server.js';
import {
	restoreSimulatorState,
	saveSimulatorState,
	type SimulatorParts
} from './product/simulator/state-file.js';

const READINESS_TIMEOUT_MS = 3_000;
const SENTRY_FLUSH_TIMEOUT_MS = 2_000;

// The bridge's migrations keep drizzle's default table, which every database of the bridge holds.
const MIGRATION_HISTORY: MigrationHistory = {
	folder: fileURLToPath(new URL('../drizzle', import.meta.url)),
	table: '__drizzle_migrations'
};

async function start(config: Config, logger: Logger): Promise<void> {
	const database = connectDatabase(config.databaseUrl);
	await migrateUnderLock(database, MIGRATION_HISTORY);
	const secretBox = makeSecretBox(config.tokenEncryptionKey);
	// A bridge that is being removed ends its links, whatever key sealed them.
	if (!config.isBeingRemoved) await ensureKeyOpensLinks({ database, secretBox, logger });
	const metrics = makeMetrics();
	const gateway = makeHomeserverGateway(config);
	const stuckAfterMs = config.workerStuckMs;
	// A bridge that is being removed names nobody: none may link, and none is offered a sign-in.
	const allowlist = makeAllowlist(config.tenants, config.isBeingRemoved ? [] : config.allowlist);
	const noticeLanguages = makeNoticeLanguages({
		database,
		metrics,
		bridgeLanguage: config.bridgeLanguage,
		source: config.personLanguagesFromTwakeChat ? makeTwakeChatSource({ gateway, logger }) : null,
		pauseMs: config.personLanguagePauseMs,
		isBeingRemoved: config.isBeingRemoved,
		allowlist
	});
	const relay = makeHomeserverOutboxRelay({
		database,
		gateway,
		logger,
		metrics,
		fetchNoticeLanguage: (audience) => noticeLanguages.fetchLanguage(audience),
		stuckAfterMs,
		retryMs: config.homeserverOutboxRetryMs
	});
	const product = makeProductSide(config, logger);
	const linkNotices = {
		publicUrl: config.publicUrl,
		findTenantName: (tenantId: string) => allowlist.findTenant(tenantId)?.name ?? tenantId,
		onNoticeQueued: () => relay.wake()
	};
	const adapter = makeLinkBreakingAdapter(product.adapter, { database, logger, linkNotices });
	const subscriptionCalls = { adapter, secretBox, logger, metrics, linkNotices };
	const deleteEnded = (ended: readonly EndedSubscription[]): Promise<void> =>
		deleteEndedSubscriptions(subscriptionCalls, ended);
	const subscriptionManager = makeSubscriptionManager({
		...subscriptionCalls,
		database,
		settings: config.subscriptions,
		retries: config.retries,
		urls: makeNotificationUrls(config.publicUrl),
		stuckAfterMs
	});
	const ghosts = new GhostDirectory(gateway, {
		localpartPrefix: config.ghostLocalpartPrefix,
		homeserverName: config.homeserverName,
		photoRereadMs: config.photoRereadMs
	});
	const botRooms = new BridgeBotRooms(gateway);
	const internalUserRooms = new InternalUserRooms(gateway, logger);
	// One memory for the process: the workers that look for the link a person's chat goes through
	// share it, so that what one learned of a chat saves the others the call Teams would refuse.
	const chatLinks = new ChatLinkMemory();
	const bridgingDeps = {
		...subscriptionCalls,
		database,
		gateway,
		ghosts,
		botRooms,
		internalUserRooms,
		chatLinks,
		homeserverName: config.homeserverName,
		bridgeLanguage: config.bridgeLanguage,
		stuckAfterMs,
		retries: config.retries,
		reactionListingMs: config.reactionListingMs,
		messageIdRetentionMs: config.messageIdRetentionMs
	};
	const inboxWorker = makeInboxWorker(bridgingDeps);
	const catchUpWorker = makeCatchUpWorker({
		...subscriptionCalls,
		database,
		retries: config.retries,
		reconciliationMs: config.reconciliationMs,
		stuckAfterMs,
		onStored: () => inboxWorker.wake()
	});
	const sendQueueDeps = {
		...bridgingDeps,
		fileUrls: config.fileUrlsEnabled
			? { publicUrl: config.publicUrl, lifetimeMs: config.fileUrlLifetimeMs }
			: null,
		onNoticeQueued: () => relay.wake()
	};
	const sendQueueWorker = makeSendQueueWorker(sendQueueDeps);
	const chatRequestWorker = makeChatRequestWorker({
		...bridgingDeps,
		onNoticeQueued: () => relay.wake()
	});
	const reopeningWorker = makeReopeningWorker({
		...bridgingDeps,
		fetchNoticeLanguage: (audience) => noticeLanguages.fetchLanguage(audience),
		onNoticeQueued: () => relay.wake()
	});
	const memberChangeWorker = makeMemberChangeWorker({
		...bridgingDeps,
		allowlist,
		onNoticeQueued: () => relay.wake()
	});
	const addRequestWorker = makeAddRequestWorker({
		database,
		gateway,
		logger,
		stuckAfterMs,
		onNoticeQueued: () => relay.wake(),
		onChangeQueued: () => memberChangeWorker.wake()
	});
	const roomReviewWorker = makeRoomReviewWorker({
		...bridgingDeps,
		retryMs: config.homeserverOutboxRetryMs,
		onNoticeQueued: () => relay.wake()
	});
	const directChatCheckWorker = makeDirectChatCheckWorker({
		database,
		gateway,
		logger,
		stuckAfterMs,
		retryMs: config.homeserverOutboxRetryMs,
		onNoticeQueued: () => relay.wake()
	});
	const firstMessageWorker = makeFirstMessageWorker({
		database,
		gateway,
		allowlist,
		publicUrl: config.publicUrl,
		logger,
		lookupIntervalMs: config.matrixAccountLookupMs,
		stuckAfterMs,
		onNoticeQueued: () => relay.wake()
	});
	const linkAddressWorker = makeLinkAddressWorker({
		...subscriptionCalls,
		database,
		allowlist,
		stuckAfterMs,
		onNoticeQueued: () => relay.wake()
	});
	const fileUrlPurge = makeFileUrlPurge({
		database,
		logger,
		lifetimeMs: config.fileUrlLifetimeMs,
		stuckAfterMs
	});
	const messageIdPurge = makeMessageIdPurge({
		database,
		logger,
		retentionMs: config.messageIdRetentionMs,
		stuckAfterMs
	});
	registerReadGauge(metrics.registry, {
		name: 'teams_connect_send_queue_pending',
		help: 'Messages waiting in the send queue, read at each scrape',
		labelNames: [],
		read: async () => [{ labels: {}, value: await countWaitingMessages(database) }],
		logger
	});
	registerReadGauge(metrics.registry, {
		name: 'teams_connect_links',
		help: 'Links, by state (active, broken) and kind (guest, licensed), read at each scrape',
		labelNames: ['state', 'kind'],
		read: async () =>
			(await fetchLinkCounts(database)).map(({ state, kind, count }) => ({
				labels: { state, kind },
				value: count
			})),
		logger
	});
	// A homeserver transaction or a link may leave work for each of these workers.
	const wakeWorkers = (): void => {
		relay.wake();
		subscriptionManager.wake();
		sendQueueWorker.wake();
		chatRequestWorker.wake();
		reopeningWorker.wake();
		addRequestWorker.wake();
		memberChangeWorker.wake();
		roomReviewWorker.wake();
		directChatCheckWorker.wake();
	};

	let shuttingDown = false;
	const app = makeHttpServer({
		isLive: () =>
			!relay.isStuck() &&
			!subscriptionManager.isStuck() &&
			!inboxWorker.isStuck() &&
			!catchUpWorker.isStuck() &&
			!sendQueueWorker.isStuck() &&
			!chatRequestWorker.isStuck() &&
			!reopeningWorker.isStuck() &&
			!addRequestWorker.isStuck() &&
			!memberChangeWorker.isStuck() &&
			!roomReviewWorker.isStuck() &&
			!directChatCheckWorker.isStuck() &&
			!firstMessageWorker.isStuck() &&
			!linkAddressWorker.isStuck() &&
			!fileUrlPurge.isStuck() &&
			!messageIdPurge.isStuck(),
		checkReadiness: makeReadinessCheck(
			{
				database: () => database.isAnswering(),
				homeserver: async () => (await gateway.ensureBot()).ok && (await gateway.isTokenAccepted()),
				teams: () => adapter.isHealthy()
			},
			() => shuttingDown,
			READINESS_TIMEOUT_MS
		)
	});
	registerSignInRoutes(app, {
		database,
		adapter,
		fetchDoublePuppetUserId: (matrixUserId) => gateway.fetchDoublePuppetUserId(matrixUserId),
		allowlist,
		secretBox,
		logger,
		redirectUri: computeRedirectUri(config),
		statePrefix: config.signInStatePrefix,
		twakeChatUrl: config.twakeChatUrl,
		signInTimeoutMs: config.signInTimeoutMs,
		onLinked: wakeWorkers
	});
	// A bridge that is being removed accepts no new chat, which its removal would leave out.
	const botHandler = config.isBeingRemoved
		? makeRemovedBotEventHandler(gateway.botUserId)
		: makeBotEventHandler({
				botUserId: gateway.botUserId,
				homeserverName: config.homeserverName,
				allowlist,
				linkCommands: makeLinkCommands({
					allowlist,
					publicUrl: config.publicUrl,
					deleteEndedSubscriptions: deleteEnded
				})
			});
	registerTransactionRoutes(app, {
		database,
		hsToken: config.hsToken,
		logger,
		metrics,
		isBridgeUser: (userId) => gateway.isBridgeUser(userId),
		handlers: [
			botHandler,
			makeSendQueueHandler(logger, config.messageIdRetentionMs),
			makeFileUrlHandler(logger),
			makeMemberChangeHandler({
				botUserId: gateway.botUserId,
				isBridgeUser: (userId) => gateway.isBridgeUser(userId),
				logger
			}),
			makeGhostInviteHandler({
				botUserId: gateway.botUserId,
				isBridgeUser: (userId) => gateway.isBridgeUser(userId),
				logger
			}),
			makePortalRoomEncryptionHandler(logger)
		],
		onApplied: wakeWorkers
	});
	registerFileUrlRoutes(app, {
		database,
		gateway,
		logger,
		metrics,
		enabled: config.fileUrlsEnabled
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
	await product.start();
	// Before any worker runs: a failure here stops the process with no call cut short. Before the
	// HTTP server too, so that the process is not ready, and nobody stops it, until it installed its
	// shutdown: a SIGTERM while it waits for the send queue's lock would end it without one.
	await settleInterruptedSends(sendQueueDeps);
	await requestCatchUpsAfterLongStop({ database, logger });
	if (config.isBeingRemoved) {
		await queueBridgeRemoval({ database, logger, deleteEndedSubscriptions: deleteEnded });
	} else {
		await endLinksTheAllowlistNoLongerAllows({
			database,
			allowlist,
			logger,
			deleteEndedSubscriptions: deleteEnded
		});
		await forgetLanguagesTheAllowlistNoLongerNames({ database, allowlist, logger });
	}
	await endOffersAndNoticesTheAllowlistNoLongerNames({ database, allowlist, logger });
	await app.listen({ host: config.httpHost, port: config.httpPort });
	relay.start();
	subscriptionManager.start();
	inboxWorker.start();
	catchUpWorker.start();
	sendQueueWorker.start();
	chatRequestWorker.start();
	reopeningWorker.start();
	addRequestWorker.start();
	memberChangeWorker.start();
	roomReviewWorker.start();
	directChatCheckWorker.start();
	firstMessageWorker.start();
	linkAddressWorker.start();
	fileUrlPurge.start();
	messageIdPurge.start();
	installShutdown({
		service: 'bridge',
		logger,
		deadlineMs: config.shutdownDeadlineMs,
		onStart: () => {
			shuttingDown = true;
		},
		steps: [
			{ name: 'homeserver outbox', run: () => relay.stop() },
			// Before the people's languages, which its messages are written in.
			{ name: 'chat reopenings', run: () => reopeningWorker.stop() },
			{ name: 'person languages', run: () => noticeLanguages.close() },
			{ name: 'subscription manager', run: () => subscriptionManager.stop() },
			{ name: 'catch-up', run: () => catchUpWorker.stop() },
			{ name: 'inbox worker', run: () => inboxWorker.stop() },
			{ name: 'send queue', run: () => sendQueueWorker.stop() },
			{ name: 'chat requests', run: () => chatRequestWorker.stop() },
			{ name: 'add requests', run: () => addRequestWorker.stop() },
			{ name: 'member changes', run: () => memberChangeWorker.stop() },
			{ name: 'room reviews', run: () => roomReviewWorker.stop() },
			{ name: 'bridge bot direct chat checks', run: () => directChatCheckWorker.stop() },
			{ name: 'bridge bot first messages', run: () => firstMessageWorker.stop() },
			{ name: 'link addresses', run: () => linkAddressWorker.stop() },
			{ name: 'file URL purge', run: () => fileUrlPurge.stop() },
			{ name: 'message id purge', run: () => messageIdPurge.stop() },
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
	logger.info({ httpPort: config.httpPort, metricsPort: config.metricsPort }, 'bridge started');
}

// What plays Microsoft Teams, the bridge's product side: its adapter, and what starts and stops
// with the bridge, the simulator's sign-in pages and control surface.
interface ProductSide {
	readonly adapter: TeamsAdapter;
	start(): Promise<void>;
	readonly shutdownSteps: readonly ShutdownStep[];
}

function makeProductSide(config: Config, logger: Logger): ProductSide {
	switch (config.teamsAdapter) {
		case 'graph':
			return {
				adapter: makeGraphAdapter({ client: config.microsoft, logger }),
				start: () => Promise.resolve(),
				shutdownSteps: []
			};
		case 'simulator':
			return makeSimulator(config);
	}
}

// The sign-in's redirect URI, the app registration's: the setting's, or the one under the bridge's
// public address.
function computeRedirectUri(config: Config): string {
	return config.signInRedirectUri ?? makeRedirectUri(config.publicUrl);
}

// The simulator plays the declared tenants, which know the bridge as their app registration. It
// lives in the bridge's process; only its pages and control surface have a port of their own. With a
// state file, it takes up what Microsoft held when the last process stopped, before any worker
// calls it, and writes it again once the workers and its control surface have stopped.
function makeSimulator(config: Config): ProductSide {
	const { microsoft: client } = config;
	const microsoft = new SimulatedMicrosoft(
		{
			clientId: client.clientId,
			credential: isCertificateClient(client)
				? { certificate: client.credential.certificate }
				: { secret: client.clientSecret },
			redirectUri: computeRedirectUri(config),
			authorityUrl: config.simulator.publicUrl
		},
		listTenants(config.tenants)
	);
	const graph = new SimulatedGraph(microsoft);
	const chats = new SimulatedChats(microsoft, graph);
	const parts: SimulatorParts = { microsoft, graph, chats };
	const server = makeSimulatorServer(microsoft, graph, chats);
	const { stateFile } = config.simulator;
	return {
		adapter: makeSimulatorAdapter({
			...parts,
			publicUrl: config.simulator.publicUrl,
			client: config.microsoft
		}),
		start: async () => {
			if (stateFile !== null) await restoreSimulatorState(stateFile, parts);
			await server.listen({ host: config.httpHost, port: config.simulator.port });
		},
		shutdownSteps: [
			{
				name: 'simulator',
				run: async () => {
					await server.close();
					if (stateFile !== null) await saveSimulatorState(stateFile, parts);
				}
			}
		]
	};
}

const loaded = loadConfig(process.env);
if (loaded.ok) {
	const logger = makeLogger(BRIDGE_SERVICE_NAME, loaded.value.logLevel);
	try {
		await start(loaded.value, logger);
	} catch (error: unknown) {
		logger.fatal({ error: summarizeError(error) }, 'bridge failed to start');
		Sentry.captureException(error);
		await Sentry.close(SENTRY_FLUSH_TIMEOUT_MS);
		process.exit(isPortInUse(error) ? PORT_IN_USE_EXIT_CODE : 1);
	}
} else {
	makeLogger(BRIDGE_SERVICE_NAME, 'info').fatal(
		{ invalidSettings: loaded.invalid },
		'invalid environment'
	);
	process.exitCode = 1;
}

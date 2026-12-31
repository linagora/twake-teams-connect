import { inArray } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';

import type { SecretBox } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { Metrics } from '../../infra/metrics.js';
import { makeUrlUnder } from '../../infra/url.js';
import { CHANGE_TYPES, LIFECYCLE_EVENTS, type NotificationUrls } from '../../product/port.js';
import { makeTeamsCorrelationId } from '../bridging/correlation.js';
import { subscriptions } from '../subscription/schema.js';
import { isExpectedClientState } from '../subscription/subscriptions.js';
import { inbox, type InboxKind } from './schema.js';

const NOTIFICATION_PATH = 'graph/notifications';
const LIFECYCLE_PATH = 'graph/lifecycle';

// A notification names a chat message by its chat and its own id, as in
// chats('19:…@unq.gbl.spaces')/messages('1612289765949') (Chat message notifications, Microsoft
// Learn, updated 2026-04-03, read 2026-12-05). The page shows no notification of a subscription to
// one user's chats, which may put more in front: the chat and the message are looked for anywhere
// in the resource.
const CHAT_MESSAGE_RESOURCE = /chats\('([^']{1,512})'\)\/messages\('([^']{1,256})'\)/;

// What one request may carry. Microsoft documents no size for the batch of change notifications it
// posts (Change notifications through webhooks, updated 2026-04-22, and the changeNotificationCollection
// resource, updated 2026-04-07, read 2026-12-31), so both bounds are the bridge's. The body is what
// Fastify takes by default, written down since the work of a request follows it. The items go
// above what a body of that size holds of any that the bridge could admit: one carries a
// subscription id, a clientState of the bridge's own, a change type and a resource, 234 bytes at the
// least with the ids Graph uses, so no more than about 4,460 fit. The bound cuts what no subscription
// sent, and the items past it are not read.
const REQUEST_BODY_LIMIT = 1024 * 1024;
export const MAX_ITEMS_PER_REQUEST = 5_000;

// The subscriptions and the links that the one line of a request's drops names, whatever the request
// holds.
const MAX_IDS_LOGGED = 10;

const subscriptionId = z.string().min(1).max(256);
const clientState = z.string().max(256).optional();
// The array is not walked here: the bridge reads the items it takes, one by one.
const envelope = z.object({ value: z.custom<unknown[]>((value) => Array.isArray(value)) });
const changeNotification = z.object({
	subscriptionId,
	clientState,
	changeType: z.enum(CHANGE_TYPES),
	resource: z.string().max(1024)
});
const lifecycleNotification = z.object({
	subscriptionId,
	clientState,
	lifecycleEvent: z.enum(LIFECYCLE_EVENTS)
});

type InboxEvent = Pick<typeof inbox.$inferInsert, 'event' | 'resource' | 'chatId' | 'messageId'>;

// What every item Graph posts carries: its subscription, and that subscription's clientState.
interface SubscriptionItem {
	readonly subscriptionId: string;
	readonly clientState?: string | undefined;
}

// One of the two URLs Graph posts to: what it accepts, what the inbox keeps of it, the ids that log
// what was kept, and how it tells and counts what it drops.
interface InboxRoute<T extends SubscriptionItem> {
	readonly path: string;
	readonly kind: InboxKind;
	readonly schema: z.ZodType<T>;
	readonly toInboxEvent: (item: T) => InboxEvent;
	readonly makeStoredIds: (event: InboxEvent) => LogIds;
	// The message of the one line that tells what a request dropped.
	readonly droppedMessage: string;
	// Counts what a request dropped: the items it read, null for one that is not Graph's shape, and
	// how many it did not read, past the bound.
	readonly countDropped: (items: ReadonlyArray<T | null>, unread: number) => void;
}

// What the items of one request dropped, told once the request is read: the work of a request grows
// with the items it holds, and not with the lines it writes.
interface Drops<T extends SubscriptionItem> {
	readonly dropped: Array<T | null>;
	// The items past the bound, which were not read.
	readonly unread: number;
	readonly reasons: Map<string, number>;
	readonly subscriptionIds: Set<string>;
	readonly linkIds: Set<string>;
}

interface Admitted<T extends SubscriptionItem> {
	readonly item: T;
	readonly linkId: string;
}

export interface NotificationEndpointDeps {
	readonly database: DatabaseHandle;
	readonly secretBox: SecretBox;
	readonly logger: Logger;
	readonly metrics: Metrics;
	// Called once what Graph posted waits in the inbox, with its kind: a notification waits for the
	// inbox worker, a lifecycle event for the subscription manager.
	readonly onStored: (kind: InboxKind) => void;
}

export function makeNotificationUrls(publicUrl: string): NotificationUrls {
	return {
		notificationUrl: makeUrlUnder(publicUrl, NOTIFICATION_PATH).toString(),
		lifecycleNotificationUrl: makeUrlUnder(publicUrl, LIFECYCLE_PATH).toString()
	};
}

// Graph's change notifications and lifecycle events, which Microsoft posts over public HTTPS. Each
// carries its subscription's clientState, which stands in for a signature: what an unknown
// subscription sent, or what carries another clientState, is dropped. The rest waits in the inbox,
// and Graph gets its answer without the TeamsAdapter being called. A failure gets 500, and Graph
// posts again. A request that passes 1 MiB is refused with 413; one that holds more than
// MAX_ITEMS_PER_REQUEST items gets 202 for the first ones, the others dropped as the rest are, and
// one line of the log tells everything a request dropped, with its count.
export function registerNotificationRoutes(
	app: FastifyInstance,
	deps: NotificationEndpointDeps
): void {
	registerInboxRoute(app, deps, {
		path: NOTIFICATION_PATH,
		kind: 'notification',
		schema: changeNotification,
		toInboxEvent: (item) => {
			const [, chatId = null, messageId = null] = CHAT_MESSAGE_RESOURCE.exec(item.resource) ?? [];
			return { event: item.changeType, resource: item.resource, chatId, messageId };
		},
		// A chat message's correlation id starts with its notification.
		makeStoredIds: ({ event: changeType, chatId, messageId }): LogIds =>
			typeof chatId === 'string' && typeof messageId === 'string'
				? { changeType, messageId, correlationId: makeTeamsCorrelationId(chatId, messageId) }
				: { changeType },
		droppedMessage: 'notification dropped',
		countDropped: (items, unread) => {
			deps.metrics.notifications.inc({ outcome: 'rejected' }, items.length + unread);
		}
	});
	registerInboxRoute(app, deps, {
		path: LIFECYCLE_PATH,
		kind: 'lifecycle',
		schema: lifecycleNotification,
		toInboxEvent: (item) => ({ event: item.lifecycleEvent }),
		makeStoredIds: ({ event }) => ({ lifecycleEvent: event }),
		droppedMessage: 'lifecycle event dropped',
		countDropped: (items, unread) => {
			const counts = new Map<string, number>();
			for (const item of items) {
				const event = item?.lifecycleEvent ?? 'unknown';
				counts.set(event, (counts.get(event) ?? 0) + 1);
			}
			if (unread > 0) counts.set('unknown', (counts.get('unknown') ?? 0) + unread);
			for (const [event, count] of counts) {
				deps.metrics.lifecycleEvents.inc({ event, result: 'rejected' }, count);
			}
		}
	});
}

function registerInboxRoute<T extends SubscriptionItem>(
	app: FastifyInstance,
	deps: NotificationEndpointDeps,
	route: InboxRoute<T>
): void {
	app.post(`/${route.path}`, { bodyLimit: REQUEST_BODY_LIMIT }, async (request, reply) => {
		const token = findValidationToken(request.query);
		if (token !== null) return sendValidationToken(reply, token);
		const received = envelope.safeParse(request.body);
		if (!received.success) return reply.code(400).send({ error: 'Expected a value array' });
		try {
			await saveInboxItems(deps, route, received.data.value, request.id);
			return await reply.code(202).send();
		} catch (error: unknown) {
			const ids = { requestId: request.id, kind: route.kind };
			reportError(deps.logger, error, ids, 'inbox items not stored');
			return reply.code(500).send({ error: 'Not stored' });
		}
	});
}

// Graph validates both URLs when it creates or renews a subscription: the decoded token comes back
// as plain text.
function findValidationToken(query: unknown): string | null {
	if (typeof query !== 'object' || query === null || !('validationToken' in query)) return null;
	return typeof query.validationToken === 'string' ? query.validationToken : null;
}

async function sendValidationToken(reply: FastifyReply, token: string): Promise<FastifyReply> {
	return reply
		.code(200)
		.header('x-content-type-options', 'nosniff')
		.type('text/plain; charset=utf-8')
		.send(token);
}

async function saveInboxItems<T extends SubscriptionItem>(
	deps: NotificationEndpointDeps,
	route: InboxRoute<T>,
	items: readonly unknown[],
	requestId: string
): Promise<void> {
	const taken = items.slice(0, MAX_ITEMS_PER_REQUEST);
	const drops = makeDrops<T>(items.length - taken.length);
	const admitted = await admit(deps, parseEach(route.schema, taken), drops);
	reportDrops(deps, route, drops, requestId);
	if (admitted.length === 0) return;
	const rows = admitted.map(({ item, linkId }) => ({
		kind: route.kind,
		linkId,
		subscriptionId: item.subscriptionId,
		...route.toInboxEvent(item)
	}));
	await deps.database.db.insert(inbox).values(rows);
	for (const row of rows) {
		const ids = { requestId, kind: route.kind, linkId: row.linkId, ...route.makeStoredIds(row) };
		deps.logger.info(ids, 'inbox item stored');
	}
	deps.onStored(route.kind);
}

// Each item on its own: one that is not Graph's shape is dropped, and the others still count.
function parseEach<T extends SubscriptionItem>(
	schema: z.ZodType<T>,
	items: readonly unknown[]
): Array<T | null> {
	return items.map((item) => {
		const parsed = schema.safeParse(item);
		return parsed.success ? parsed.data : null;
	});
}

function makeDrops<T extends SubscriptionItem>(unread: number): Drops<T> {
	return {
		dropped: [],
		unread,
		reasons: new Map(),
		subscriptionIds: new Set(),
		linkIds: new Set()
	};
}

function recordDrop<T extends SubscriptionItem>(
	drops: Drops<T>,
	item: T | null,
	reason: string,
	linkId: string | null
): void {
	drops.dropped.push(item);
	drops.reasons.set(reason, (drops.reasons.get(reason) ?? 0) + 1);
	if (item !== null) addUpToLogLimit(drops.subscriptionIds, item.subscriptionId);
	if (linkId !== null) addUpToLogLimit(drops.linkIds, linkId);
}

function addUpToLogLimit(ids: Set<string>, id: string): void {
	if (ids.size < MAX_IDS_LOGGED) ids.add(id);
}

// One line for everything a request dropped, with the count of each reason and some of the ids,
// and the count of the metric; never a clientState, a resource or anything else the request wrote.
function reportDrops<T extends SubscriptionItem>(
	deps: NotificationEndpointDeps,
	route: InboxRoute<T>,
	drops: Drops<T>,
	requestId: string
): void {
	const dropped = drops.dropped.length + drops.unread;
	if (dropped === 0) return;
	const reasons = new Map(drops.reasons);
	if (drops.unread > 0) reasons.set('too many items', drops.unread);
	deps.logger.warn(
		{
			requestId,
			kind: route.kind,
			dropped,
			reasons: Object.fromEntries(reasons),
			subscriptionIds: [...drops.subscriptionIds],
			linkIds: [...drops.linkIds]
		},
		route.droppedMessage
	);
	route.countDropped(drops.dropped, drops.unread);
}

// Keeps what a known subscription sent with its clientState; drops the rest, for the request's one
// line to tell.
async function admit<T extends SubscriptionItem>(
	deps: NotificationEndpointDeps,
	items: ReadonlyArray<T | null>,
	drops: Drops<T>
): Promise<Array<Admitted<T>>> {
	const ids = [...new Set(items.flatMap((item) => (item === null ? [] : [item.subscriptionId])))];
	const known =
		ids.length === 0
			? []
			: await deps.database.db
					.select({
						linkId: subscriptions.linkId,
						subscriptionId: subscriptions.subscriptionId,
						clientState: subscriptions.clientState,
						keyId: subscriptions.keyId
					})
					.from(subscriptions)
					.where(inArray(subscriptions.subscriptionId, ids));
	const knownById = new Map<string, (typeof known)[number]>();
	for (const subscription of known) {
		if (subscription.subscriptionId !== null) {
			knownById.set(subscription.subscriptionId, subscription);
		}
	}
	const admitted: Array<Admitted<T>> = [];
	for (const item of items) {
		if (item === null) {
			recordDrop(drops, null, 'malformed', null);
			continue;
		}
		const subscription = knownById.get(item.subscriptionId);
		if (subscription === undefined) {
			recordDrop(drops, item, 'unknown subscription', null);
			continue;
		}
		if (!isExpectedClientState(deps.secretBox, subscription, item.clientState)) {
			recordDrop(drops, item, 'client state mismatch', subscription.linkId);
			continue;
		}
		admitted.push({ item, linkId: subscription.linkId });
	}
	return admitted;
}

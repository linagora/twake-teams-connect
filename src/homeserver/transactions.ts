import { createHash } from 'node:crypto';
import { and, isNotNull, ne, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { isSameSecret } from '../infra/crypto.js';
import type { DatabaseHandle, DatabaseTransaction } from '../infra/db.js';
import { reportError } from '../infra/errors.js';
import type { Logger } from '../infra/logger.js';
import type { Metrics } from '../infra/metrics.js';
import { parseTransaction, type InboundEvent } from './events.js';
import { homeserverTransactions } from './schema.js';

// A homeserver batches at most a hundred events per transaction, each up to 64 KiB.
const TRANSACTION_BODY_LIMIT = 16 * 1024 * 1024;

// Leaves work for after the commit, such as a call to Microsoft: it runs only once the
// transaction is applied, without holding the homeserver's answer, and its failure is reported.
export type AfterCommit = (action: () => Promise<void>) => void;

// A handler only writes to the database, in the transaction that records the homeserver
// transaction's id; calls to the homeserver go through the outbox, and any other call waits for
// the commit. It fails by throwing, which rolls the transaction back: the homeserver then delivers
// it again.
export type EventHandler = (
	tx: DatabaseTransaction,
	event: InboundEvent,
	afterCommit: AfterCommit,
	transactionId: string
) => Promise<void>;

export interface TransactionRouteDeps {
	readonly database: DatabaseHandle;
	readonly hsToken: string;
	readonly logger: Logger;
	readonly metrics: Metrics;
	readonly isBridgeUser: (userId: string) => boolean;
	readonly handlers: readonly EventHandler[];
	readonly onApplied: () => void;
}

type TransactionOutcome = 'applied' | 'duplicate';

interface AppliedTransaction {
	readonly outcome: TransactionOutcome;
	readonly afterCommit: ReadonlyArray<() => Promise<void>>;
}

// The inbound half of the homeserver gateway: the Application Service transactions endpoint.
export function registerTransactionRoutes(app: FastifyInstance, deps: TransactionRouteDeps): void {
	app.put<{ Params: { txnId: string } }>(
		'/_matrix/app/v1/transactions/:txnId',
		{ bodyLimit: TRANSACTION_BODY_LIMIT },
		async (request, reply) => {
			const token = checkHomeserverToken(request, deps.hsToken);
			if (token === 'missing') {
				return reply.code(401).send({ errcode: 'M_UNAUTHORIZED', error: 'Missing token' });
			}
			if (token === 'wrong') {
				return reply.code(403).send({ errcode: 'M_FORBIDDEN', error: 'Wrong token' });
			}
			const transactionId = request.params.txnId;
			const transaction = parseTransaction(request.body);
			if (transaction === null) {
				return reply.code(400).send({ errcode: 'M_BAD_JSON', error: 'Malformed transaction' });
			}
			const events = transaction.events.filter((event) => !deps.isBridgeUser(event.sender));
			try {
				const { outcome, afterCommit } = await applyTransaction(
					deps,
					{ id: transactionId, eventsDigest: computeEventsDigest(transaction.eventIds) },
					events
				);
				deps.metrics.homeserverTransactions.inc({ outcome });
				deps.logger.info(
					{ transactionId, outcome, events: events.length, ignored: transaction.ignored },
					'homeserver transaction'
				);
				if (outcome === 'applied') deps.onApplied();
				for (const action of afterCommit) {
					action().catch((error: unknown) => {
						reportError(deps.logger, error, { transactionId }, 'work after the commit failed');
					});
				}
				return reply.send({});
			} catch (error: unknown) {
				deps.metrics.homeserverTransactions.inc({ outcome: 'failed' });
				reportError(deps.logger, error, { transactionId }, 'homeserver transaction failed');
				return reply.code(500).send({ errcode: 'M_UNKNOWN', error: 'Transaction not applied' });
			}
		}
	);
}

function computeEventsDigest(eventIds: readonly string[]): string {
	return createHash('sha256').update(eventIds.join('\n')).digest('base64url');
}

async function applyTransaction(
	deps: TransactionRouteDeps,
	{ id, eventsDigest }: { readonly id: string; readonly eventsDigest: string },
	events: readonly InboundEvent[]
): Promise<AppliedTransaction> {
	const afterCommit: Array<() => Promise<void>> = [];
	const leave: AfterCommit = (action) => {
		afterCommit.push(action);
	};
	const outcome = await deps.database.db.transaction(async (tx): Promise<TransactionOutcome> => {
		const recorded = await tx
			.insert(homeserverTransactions)
			.values({ id, eventsDigest })
			.onConflictDoUpdate({
				target: homeserverTransactions.id,
				set: { eventsDigest, appliedAt: sql`now()` },
				setWhere: and(
					isNotNull(homeserverTransactions.eventsDigest),
					ne(homeserverTransactions.eventsDigest, eventsDigest)
				)
			})
			.returning({ id: homeserverTransactions.id });
		if (recorded.length === 0) return 'duplicate';
		for (const event of events) {
			for (const handle of deps.handlers) await handle(tx, event, leave, id);
		}
		return 'applied';
	});
	return { outcome, afterCommit };
}

// The homeserver sends its token as a bearer token; older ones put it in the query string.
function checkHomeserverToken(
	request: FastifyRequest,
	expected: string
): 'valid' | 'missing' | 'wrong' {
	const header = request.headers.authorization;
	const query: unknown = request.query;
	const fromQuery =
		typeof query === 'object' && query !== null && 'access_token' in query
			? query.access_token
			: null;
	const given = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : fromQuery;
	if (typeof given !== 'string' || given === '') return 'missing';
	return isSameSecret(given, expected) ? 'valid' : 'wrong';
}

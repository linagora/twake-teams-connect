import { randomUUID } from 'node:crypto';
import { describe, expect, inject, it } from 'vitest';

import {
	findFreePort,
	makeStandaloneEnv,
	startBridge,
	type BridgeEnv,
	type RunningBridge
} from './harness/bridge-process.js';
import { startFakeSentry, type FakeSentry } from './harness/fake-sentry.js';
import { LogGuard } from './harness/log-guard.js';
import { createDatabase, startPostgres } from './harness/postgres.js';
import { isLive, putTransaction } from './harness/stack.js';
import { waitForValue, waitUntil } from './harness/wait.js';

describe('the error reports', () => {
	it('reports a failing transaction with ids only, after reporting the same database failure', async () => {
		const postgres = await startPostgres();
		const logGuard = new LogGuard();
		const canary = logGuard.makeCanary();

		await withReportingBridge(
			await createDatabase(postgres.adminUrl),
			async ({ bridge, sentry, putEvents }) => {
				await postgres.container.remove();
				await waitUntil(
					async () => sentry.envelopes.some((envelope) => envelope.includes('"exception"')),
					'the report of the database failure'
				);
				const transactionId = randomUUID();

				const status = await putEvents(transactionId, [
					{
						type: 'm.room.message',
						room_id: '!room:localhost',
						sender: '@alice:localhost',
						event_id: `$${randomUUID()}`,
						content: { msgtype: 'm.text', body: `chat partner@example.org ${canary}` }
					}
				]);

				expect(status).toBe(500);
				await expectReport(sentry, transactionId, logGuard);
				expect(logGuard.findViolations(bridge.process)).toEqual([]);
			}
		);
	});

	it('keeps the parameters of a failed query out of the report', async () => {
		const logGuard = new LogGuard();
		const canary = logGuard.makeCanary();

		await withReportingBridge(
			await createDatabase(inject('postgresAdminUrl')),
			async ({ bridge, sentry, putEvents }) => {
				const transactionId = randomUUID();

				// Postgres refuses a NUL character in text: recording this direct chat fails on a
				// query whose parameters are the room and user ids, which hold the canary.
				const status = await putEvents(transactionId, [
					{
						type: 'm.room.member',
						room_id: `!${canary}\u0000:localhost`,
						sender: `@${canary}:localhost`,
						state_key: '@teamsbot:localhost',
						event_id: `$${randomUUID()}`,
						content: { membership: 'invite', is_direct: true }
					}
				]);

				expect(status).toBe(500);
				await expectReport(sentry, transactionId, logGuard);
				expect(logGuard.findViolations(bridge.process)).toEqual([]);
			}
		);
	});

	it('reports a sign-in that fails, and tells the browser in a page', async () => {
		const postgres = await startPostgres();
		const logGuard = new LogGuard();
		const [token, state, code] = [
			logGuard.makeCanary(),
			logGuard.makeCanary(),
			logGuard.makeCanary()
		];

		await withReportingBridge(
			await createDatabase(postgres.adminUrl),
			async ({ bridge, sentry }) => {
				await postgres.container.remove();
				await waitUntil(
					async () => sentry.envelopes.some((envelope) => envelope.includes('"exception"')),
					'the report of the database failure'
				);

				const pages = [
					await fetch(new URL(`signin/${token}`, bridge.httpUrl)),
					await fetch(new URL(`signin/callback?state=${state}&code=${code}`, bridge.httpUrl))
				];

				for (const page of pages) {
					expect(page.status).toBe(500);
					expect(page.headers.get('content-type')).toContain('text/html');
					expect(await page.text()).toContain('La passerelle n’a pas pu traiter votre connexion');
				}
				for (const operation of ['sign-in start failed', 'sign-in callback failed']) {
					await waitUntil(
						async () => sentry.envelopes.some((envelope) => envelope.includes(operation)),
						`the report of a ${operation}`
					);
				}
				const reportLines = sentry.envelopes.flatMap((envelope) => envelope.split('\n'));
				expect(logGuard.findViolations({ stdout: [], stderr: reportLines })).toEqual([]);
				expect(logGuard.findViolations(bridge.process)).toEqual([]);
			}
		);
	});
});

interface ReportingBridge {
	readonly bridge: RunningBridge;
	readonly sentry: FakeSentry;
	putEvents(transactionId: string, events: readonly object[]): Promise<number>;
}

// A bridge that reports its errors to a fake Sentry, live on the given database.
async function withReportingBridge(
	databaseUrl: string,
	test: (running: ReportingBridge) => Promise<void>
): Promise<void> {
	const sentry = await startFakeSentry();
	try {
		const env: BridgeEnv = { ...makeStandaloneEnv(databaseUrl), SENTRY_DSN: sentry.dsn };
		const bridge = await startBridge(env, await findFreePort());
		try {
			await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to be live');
			await test({
				bridge,
				sentry,
				putEvents: (transactionId, events) =>
					putTransaction(bridge.httpUrl, transactionId, events, env['APPSERVICE_HS_TOKEN'] ?? null)
			});
		} finally {
			await bridge.process.stop();
		}
	} finally {
		await sentry.close();
	}
}

// The transaction's report arrives, and no report holds a canary or an email address.
async function expectReport(
	sentry: FakeSentry,
	transactionId: string,
	logGuard: LogGuard
): Promise<void> {
	const report = await waitForValue(
		async () => sentry.envelopes.find((envelope) => envelope.includes(transactionId)) ?? null,
		'the report of the transaction'
	);
	expect(report).toContain('"exception"');
	const reportLines = sentry.envelopes.flatMap((envelope) => envelope.split('\n'));
	expect(logGuard.findViolations({ stdout: [], stderr: reportLines })).toEqual([]);
}

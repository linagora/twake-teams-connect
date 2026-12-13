import { fastify, type FastifyInstance } from 'fastify';
import { setTimeout as sleep } from 'node:timers/promises';

export interface ReadinessReport {
	readonly ready: boolean;
	readonly failing: readonly string[];
}

export interface Probes {
	readonly isLive: () => boolean;
	readonly checkReadiness: () => Promise<ReadinessReport>;
}

export type ReadinessCheck = () => Promise<boolean>;

// A server of the bridge's. Fastify logs nothing by itself: a request line would carry a URL, and a
// legacy homeserver puts its token in the query string.
export function makeServer(): FastifyInstance {
	return fastify({ logger: false });
}

export function makeHttpServer(probes: Probes): FastifyInstance {
	const app = makeServer();
	app.get('/health/live', async (_request, reply) =>
		probes.isLive() ? reply.send({ live: true }) : reply.code(503).send({ live: false })
	);
	app.get('/health/ready', async (_request, reply) => {
		const report = await probes.checkReadiness();
		return reply.code(report.ready ? 200 : 503).send(report);
	});
	return app;
}

export function makeReadinessCheck(
	checks: Readonly<Record<string, ReadinessCheck>>,
	isShuttingDown: () => boolean,
	timeoutMs: number
): () => Promise<ReadinessReport> {
	return async () => {
		if (isShuttingDown()) return { ready: false, failing: ['shutdown'] };
		const results = await Promise.all(
			Object.entries(checks).map(async ([name, check]) => ({
				name,
				passed: await passesWithin(check, timeoutMs)
			}))
		);
		const failing = results.filter((result) => !result.passed).map((result) => result.name);
		return { ready: failing.length === 0, failing };
	};
}

async function passesWithin(check: ReadinessCheck, timeoutMs: number): Promise<boolean> {
	const timer = new AbortController();
	try {
		return await Promise.race([passes(check), failAfter(timeoutMs, timer.signal)]);
	} finally {
		timer.abort();
	}
}

async function passes(check: ReadinessCheck): Promise<boolean> {
	try {
		return await check();
	} catch {
		return false;
	}
}

async function failAfter(timeoutMs: number, signal: AbortSignal): Promise<boolean> {
	try {
		await sleep(timeoutMs, null, { signal });
		return false;
	} catch {
		return false;
	}
}

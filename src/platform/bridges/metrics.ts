import type { PlatformMetrics } from '../metrics.js';
import { isSampleOf, labelSample, readComment } from './metric-samples.js';
import { isProbePassing, type BridgeProbe } from './probes.js';
import type { BridgeProcess, BridgeProcesses } from './processes.js';

// Less than the ten seconds Prometheus gives a scrape by default: one bridge that does not answer
// must not take the others' metrics away.
const SCRAPE_TIMEOUT_MS = 5_000;

// The most of a bridge's metrics that the platform reads, in bytes: a page past it is no page, and
// its bridge shows as one that gave none. The platform holds every bridge's page in memory at each
// scrape.
export const MOST_BRIDGE_METRICS_BYTES = 4 * 1024 * 1024;

// The names that begin so are the platform's own, which no bridge describes or adds samples to.
const PLATFORM_METRIC_PREFIX = 'teams_connect_platform_';

// What the platform looks at in each bridge at each scrape: its two probes, which no kubelet asks,
// so that a bridge that still runs with a stuck worker shows, and whether it gave its metrics.
const BRIDGE_CHECKS = ['live', 'ready', 'metrics'] as const;

// A metric's HELP and TYPE lines, each once, and its samples, which Prometheus' text format wants
// in one group.
interface MetricFamily {
	help: string | null;
	type: string | null;
	readonly samples: string[];
}

// A bridge's metrics in Prometheus' text format, or null when its process does not run, or they do
// not answer in time, or they are longer than the platform reads.
export async function fetchBridgeMetrics(
	bridge: BridgeProcess | null,
	timeoutMs: number
): Promise<string | null> {
	if (bridge === null || !bridge.isRunning()) return null;
	try {
		const answer = await fetch(`http://127.0.0.1:${bridge.ports.metrics}/metrics`, {
			signal: AbortSignal.timeout(timeoutMs)
		});
		return answer.ok ? await readUpTo(answer, MOST_BRIDGE_METRICS_BYTES) : null;
	} catch {
		return null;
	}
}

// The body as text, or null once it passes the most bytes, which it is not read past: the answer
// that announces a length too long is not read at all, and one that does not is cut off at the
// most. The caller's timeout ends a body that comes slowly.
async function readUpTo(answer: Response, mostBytes: number): Promise<string | null> {
	const announced = Number(answer.headers.get('content-length') ?? 0);
	const reader = answer.body?.getReader();
	if (reader === undefined) return '';
	if (announced > mostBytes) {
		await reader.cancel();
		return null;
	}
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > mostBytes) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks).toString('utf8');
}

// The platform's metrics and every bridge's, the bridges' with their bridge's id as the label
// bridge: Prometheus cannot find by itself the addresses of bridges that come and go. A bridge that
// gives none is left out, and its check says so, as the checks of a bridge that runs, `runningIds`,
// and has no process.
export async function renderPlatformMetrics(
	metrics: PlatformMetrics,
	processes: BridgeProcesses,
	runningIds: readonly string[]
): Promise<string> {
	const bridges = new Map<string, BridgeProcess | null>([
		...runningIds.map((id) => [id, null] as const),
		...processes.list()
	]);
	const answers = await Promise.all(
		[...bridges].map(async ([bridgeId, bridge]) => {
			const isPassing = async (probe: BridgeProbe): Promise<boolean> =>
				bridge !== null &&
				bridge.isRunning() &&
				(await isProbePassing(bridge.ports.http, probe, SCRAPE_TIMEOUT_MS));
			const [live, ready, text] = await Promise.all([
				isPassing('live'),
				isPassing('ready'),
				fetchBridgeMetrics(bridge, SCRAPE_TIMEOUT_MS)
			]);
			return { bridgeId, text, checks: { live, ready, metrics: text !== null } };
		})
	);
	// Emptied first, so that a deleted bridge leaves no sample behind.
	metrics.bridgeChecks.reset();
	for (const { bridgeId, checks } of answers) {
		for (const check of BRIDGE_CHECKS) {
			metrics.bridgeChecks.set({ bridge: bridgeId, check }, checks[check] ? 1 : 0);
		}
	}
	const families = new Map<string, MetricFamily>();
	addSamples(families, await metrics.registry.metrics(), null);
	for (const { bridgeId, text } of answers) {
		if (text !== null) addSamples(families, text, bridgeId);
	}
	return [...families.values()]
		.map(({ help, type, samples }) => {
			const comments = [help, type].filter((comment) => comment !== null);
			return `${[...comments, ...samples].join('\n')}\n`;
		})
		.join('\n');
}

// Each sample follows its metric's comments, as prom-client writes them, a histogram's _bucket,
// _sum and _count included. The platform's own text, which comes first, is kept as it is. A
// bridge's is read line by line, and what the platform cannot read whole is left out: a metric is
// described once, by the first to describe it, a sample belongs to the metric it follows, and
// carries its bridge's id as its one `bridge` label, so that nothing a bridge writes is a second
// description, a second label, or a sample of the platform's.
function addSamples(
	families: Map<string, MetricFamily>,
	text: string,
	bridgeId: string | null
): void {
	let family: MetricFamily | null = null;
	let familyName = '';
	for (const line of text.split('\n')) {
		const comment = readComment(line);
		if (comment !== null) {
			familyName = comment.name;
			family =
				bridgeId !== null && familyName.startsWith(PLATFORM_METRIC_PREFIX)
					? null
					: (families.get(familyName) ?? { help: null, type: null, samples: [] });
			if (family === null) continue;
			families.set(familyName, family);
			if (comment.kind === 'HELP') family.help ??= line;
			else family.type ??= line;
		} else if (family !== null && line !== '') {
			if (bridgeId === null) {
				family.samples.push(line);
				continue;
			}
			const sample = labelSample(line, bridgeId);
			if (sample !== null && isSampleOf(familyName, sample.name)) family.samples.push(sample.line);
		}
	}
}

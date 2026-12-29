import type { PlatformMetrics } from '../metrics.js';
import { isProbePassing, type BridgeProbe } from './probes.js';
import type { BridgeProcess, BridgeProcesses } from './processes.js';

// Less than the ten seconds Prometheus gives a scrape by default: one bridge that does not answer
// must not take the others' metrics away.
const SCRAPE_TIMEOUT_MS = 5_000;

// What the platform looks at in each bridge at each scrape: its two probes, which no kubelet asks,
// so that a bridge that still runs with a stuck worker shows, and whether it gave its metrics.
const BRIDGE_CHECKS = ['live', 'ready', 'metrics'] as const;

// A metric's HELP and TYPE lines, each once, and its samples, which Prometheus' text format wants
// in one group.
interface MetricFamily {
	readonly comments: Set<string>;
	readonly samples: string[];
}

// A bridge's metrics in Prometheus' text format, or null when its process does not run or they do
// not answer in time.
export async function fetchBridgeMetrics(
	bridge: BridgeProcess | null,
	timeoutMs: number
): Promise<string | null> {
	if (bridge === null || !bridge.isRunning()) return null;
	try {
		const answer = await fetch(`http://127.0.0.1:${bridge.ports.metrics}/metrics`, {
			signal: AbortSignal.timeout(timeoutMs)
		});
		return answer.ok ? await answer.text() : null;
	} catch {
		return null;
	}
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
		.map(({ comments, samples }) => `${[...comments, ...samples].join('\n')}\n`)
		.join('\n');
}

// Each sample follows its metric's comments, as prom-client writes them, a histogram's _bucket,
// _sum and _count included.
function addSamples(
	families: Map<string, MetricFamily>,
	text: string,
	bridgeId: string | null
): void {
	let family: MetricFamily | null = null;
	for (const line of text.split('\n')) {
		const name = /^# (?:HELP|TYPE) (\S+)/.exec(line)?.[1];
		if (name !== undefined) {
			family = families.get(name) ?? { comments: new Set(), samples: [] };
			families.set(name, family);
			family.comments.add(line);
		} else if (line !== '') {
			family?.samples.push(bridgeId === null ? line : labelSample(line, bridgeId));
		}
	}
}

function labelSample(sample: string, bridgeId: string): string {
	return sample.replace(
		/^([^{\s]+)(?:\{(.*)\})?(?= )/,
		(_match, name: string, labels: string | undefined) =>
			`${name}{bridge="${bridgeId}"${labels === undefined || labels === '' ? '' : `,${labels}`}}`
	);
}

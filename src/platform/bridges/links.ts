import type { BridgeProcess } from './processes.js';

// The admin API answers without a bridge's count of links once its metrics take this long.
const METRICS_TIMEOUT_MS = 2_000;
// The bridge's gauge of its links, by state and kind.
const LINKS_METRIC = 'teams_connect_links';

// The bridge's links, broken ones included, as its metrics count them, or null when its process
// does not run or its metrics do not answer.
export async function fetchLinkCount(bridge: BridgeProcess | null): Promise<number | null> {
	if (bridge === null || !bridge.isRunning()) return null;
	try {
		const answer = await fetch(`http://127.0.0.1:${bridge.ports.metrics}/metrics`, {
			signal: AbortSignal.timeout(METRICS_TIMEOUT_MS)
		});
		return answer.ok ? computeSampleSum(await answer.text(), LINKS_METRIC) : null;
	} catch {
		return null;
	}
}

// The sum of a metric's samples in Prometheus' text format, or null when it has none.
function computeSampleSum(text: string, name: string): number | null {
	const sample = new RegExp(`^${name}(?:\\{[^}]*\\})?\\s+(\\S+)`);
	let sum: number | null = null;
	for (const line of text.split('\n')) {
		const value = Number(sample.exec(line)?.[1]);
		if (Number.isFinite(value)) sum = (sum ?? 0) + value;
	}
	return sum;
}

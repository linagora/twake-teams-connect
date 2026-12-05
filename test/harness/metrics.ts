// The value of a Prometheus sample from the bridge's metrics, with these labels among its own, or
// null when the bridge has no such sample yet.
export async function fetchMetric(
	metricsUrl: string,
	name: string,
	labels: Readonly<Record<string, string>> = {}
): Promise<number | null> {
	const text = await (await fetch(`${metricsUrl}/metrics`)).text();
	const wanted = Object.entries(labels).map(([label, value]) => `${label}="${value}"`);
	for (const line of text.split('\n')) {
		const match = /^([a-z_]+)(?:\{(.*)\})? (\S+)$/.exec(line);
		if (match?.[1] !== name) continue;
		const own = (match[2] ?? '').split(',');
		if (wanted.every((label) => own.includes(label))) return Number(match[3]);
	}
	return null;
}

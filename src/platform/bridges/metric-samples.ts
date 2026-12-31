// What of a bridge's metrics, in Prometheus' text format, the platform gives under its own: a
// sample it reads whole, with the bridge's id as its one label bridge, and the comments that
// describe a metric once.

export interface BridgeSample {
	// The metric's name, whose family the sample belongs to.
	readonly name: string;
	readonly line: string;
}

const METRIC_NAME = /[A-Za-z_:][A-Za-z0-9_:]*/y;
const LABEL = /[ \t]*([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*"(?:[^"\\]|\\.)*"[ \t]*/y;
const VALUE =
	/[ \t]+(?:[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[+-]?Inf|NaN)(?:[ \t]+-?\d+)?[ \t]*$/y;
const COMMENT = /^# (HELP|TYPE) ([A-Za-z_:][A-Za-z0-9_:]*)(?: (.*))?$/;
const TYPES = new Set(['counter', 'gauge', 'histogram', 'summary', 'untyped']);
// The samples that a histogram or a summary adds to its family's name.
const FAMILY_SUFFIXES = ['', '_bucket', '_sum', '_count'];

export interface MetricComment {
	readonly kind: 'HELP' | 'TYPE';
	readonly name: string;
}

// The metric a HELP or TYPE line describes, or null for any other line, and for a TYPE the format
// does not know.
export function readComment(line: string): MetricComment | null {
	const match = COMMENT.exec(line);
	if (match === null) return null;
	const [, kind, name, text] = match;
	if (kind === undefined || name === undefined) return null;
	if (kind === 'TYPE' && !TYPES.has(text ?? '')) return null;
	return { kind: kind === 'HELP' ? 'HELP' : 'TYPE', name };
}

// Whether a sample of this name belongs to the family of the metric of this name.
export function isSampleOf(familyName: string, sampleName: string): boolean {
	return FAMILY_SUFFIXES.some((suffix) => sampleName === `${familyName}${suffix}`);
}

// The sample with its labels read one by one, so that none of them is the bridge's own: the
// platform's `bridge` label comes first, and a `bridge` label the line has is dropped. A line that is
// no sample, or whose labels or value a metrics page would refuse, gives null.
export function labelSample(line: string, bridgeId: string): BridgeSample | null {
	METRIC_NAME.lastIndex = 0;
	const name = METRIC_NAME.exec(line)?.[0];
	if (name === undefined) return null;
	let position = name.length;
	const kept: string[] = [];
	if (line[position] === '{') {
		position += 1;
		const seen = new Set<string>();
		for (;;) {
			if (line[position] === '}') {
				position += 1;
				break;
			}
			LABEL.lastIndex = position;
			const label = LABEL.exec(line);
			const labelName = label?.[1];
			if (label === null || labelName === undefined || seen.has(labelName)) return null;
			seen.add(labelName);
			if (labelName !== 'bridge') kept.push(label[0].trim());
			position = LABEL.lastIndex;
			if (line[position] === ',') position += 1;
			else if (line[position] !== '}') return null;
		}
	}
	VALUE.lastIndex = position;
	if (VALUE.exec(line) === null) return null;
	const labels = [`bridge="${bridgeId}"`, ...kept].join(',');
	return { name, line: `${name}{${labels}}${line.slice(position)}` };
}

// A pattern for an address that follows an organization, as an environment names it: the
// organization's id and the domain its Twake Chat is deployed for stand where `{organization}` and
// `{domain}` are. The Twake Workplace of each environment names its organizations' Services and
// hosts its own way, so that the pattern is a setting and not code.
export const PATTERN_PLACEHOLDERS = ['organization', 'domain'] as const;
export type PatternPlaceholder = (typeof PATTERN_PLACEHOLDERS)[number];

export type PatternValues = Readonly<Record<PatternPlaceholder, string>>;

const PLACEHOLDER = /\{([^{}]*)\}/g;

// The first name between braces that is no placeholder, or null when each is one.
export function findUnknownPlaceholder(pattern: string): string | null {
	for (const [, name = ''] of pattern.matchAll(PLACEHOLDER)) {
		if (!(PATTERN_PLACEHOLDERS as readonly string[]).includes(name)) return name;
	}
	return null;
}

// The pattern with each placeholder replaced by its value, which an address takes as one piece.
export function fillPattern(pattern: string, values: PatternValues): string {
	const byName: Readonly<Record<string, string | undefined>> = values;
	return pattern.replaceAll(PLACEHOLDER, (placeholder, name: string) => {
		const value = byName[name];
		return value === undefined ? placeholder : encodeURIComponent(value);
	});
}

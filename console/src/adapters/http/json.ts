// A JSON value read as an object whose keys can be looked at, or null for anything else: an array,
// a string, a number, null. What the platform answers is read through it, field by field.
export function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? Object.fromEntries(Object.entries(value))
		: null;
}

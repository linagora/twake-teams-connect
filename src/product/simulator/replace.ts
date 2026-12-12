// The simulator keeps its state in readonly containers: taking up a saved state replaces what they
// hold rather than the containers.

export function replaceEntries<K, V>(target: Map<K, V>, source: ReadonlyMap<K, V>): void {
	target.clear();
	for (const [key, value] of source) target.set(key, value);
}

export function replaceMembers<T>(target: Set<T>, source: ReadonlySet<T>): void {
	target.clear();
	for (const member of source) target.add(member);
}

export function replaceItems<T>(target: T[], source: readonly T[]): void {
	target.splice(0, target.length, ...source);
}

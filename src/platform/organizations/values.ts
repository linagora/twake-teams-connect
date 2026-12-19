import { isMap, isSeq, parseDocument, YAMLMap, type Document } from 'yaml';

// An application service the organization's Synapse loads: the chart mounts the Secret named
// secretName, key registration.yaml, on /synapse/appservices/<name>/ (docs/deploy.md).
export interface AppServiceEntry {
	readonly name: string;
	readonly secretName: string;
}

export type ValuesChange =
	| { readonly ok: true; readonly yaml: string }
	| { readonly ok: false; readonly reason: 'not a mapping' | 'entry taken' };

const EXTRA_APP_SERVICES = ['synapse', 'extraAppServices'] as const;

// Adds the bridge's entries under synapse.extraAppServices of the organization's twake-chat
// values, keeping every other value and entry, since a list there replaces the rendered one whole
// (the control plane's README, Tenant Values). An entry of the same name for another Secret means
// another bridge serves the organization: nothing changes then.
export function addAppServiceEntries(
	valuesYaml: string | null,
	entries: readonly AppServiceEntry[]
): ValuesChange {
	const document = parseValues(valuesYaml);
	const current = document === null ? null : readEntries(document);
	if (document === null || current === null) return { ok: false, reason: 'not a mapping' };
	const missing = [];
	for (const entry of entries) {
		const same = current.find((existing) => existing.name === entry.name);
		if (same === undefined) missing.push(entry);
		else if (same.secretName !== entry.secretName) return { ok: false, reason: 'entry taken' };
	}
	const list = document.getIn(EXTRA_APP_SERVICES, true);
	if (isSeq(list)) {
		for (const entry of missing) list.add(document.createNode({ ...entry }));
	} else {
		// synapse becomes a mapping first: under YAML 1.1, setIn writes a missing key as an ordered
		// map, !!omap, which the chat control plane dropped, and the organization's Synapse loaded
		// none of the entries (development platform, 2026-12-19); a key without a value made it throw.
		if (!isMap(document.get('synapse', true))) document.set('synapse', new YAMLMap());
		document.setIn(EXTRA_APP_SERVICES, document.createNode(entries.map((entry) => ({ ...entry }))));
	}
	return { ok: true, yaml: String(document) };
}

// The values without the bridge's entries, and whether they named any.
export type ValuesRemoval =
	| { readonly ok: true; readonly yaml: string; readonly removed: boolean }
	| { readonly ok: false; readonly reason: 'not a mapping' };

// Takes the bridge's entries out of synapse.extraAppServices, those of the same name and Secret,
// and keeps every other value and entry; values without them stay as they are.
export function removeAppServiceEntries(
	valuesYaml: string | null,
	entries: readonly AppServiceEntry[]
): ValuesRemoval {
	const document = parseValues(valuesYaml);
	if (document === null || readEntries(document) === null) {
		return { ok: false, reason: 'not a mapping' };
	}
	const list = document.getIn(EXTRA_APP_SERVICES, true);
	if (!isSeq(list)) return { ok: true, yaml: String(document), removed: false };
	const count = list.items.length;
	list.items = list.items.filter(
		(item) =>
			!(
				isMap(item) &&
				entries.some(
					(entry) => item.get('name') === entry.name && item.get('secretName') === entry.secretName
				)
			)
	);
	return { ok: true, yaml: String(document), removed: list.items.length < count };
}

// The values as Helm reads them, YAML 1.1, as the control plane does: null when they are not a
// mapping, which the control plane would refuse to render. Empty values render the template
// alone, as an empty mapping does.
function parseValues(valuesYaml: string | null): Document | null {
	const options = { version: '1.1' } as const;
	const document = parseDocument(valuesYaml ?? '', options);
	if (document.errors.length > 0) return null;
	if (document.contents === null) return parseDocument('{}', options);
	return isMap(document.contents) ? document : null;
}

// The entries the values name, or null when synapse or its list are not what the chart reads.
function readEntries(document: Document): AppServiceEntry[] | null {
	// A key without a value reads as null, as no list.
	if (document.get('synapse') === undefined || document.get('synapse') === null) return [];
	if (!isMap(document.get('synapse', true))) return null;
	const value: unknown = document.getIn(EXTRA_APP_SERVICES);
	if (value === undefined || value === null) return [];
	const list = document.getIn(EXTRA_APP_SERVICES, true);
	if (!isSeq(list)) return null;
	const entries: AppServiceEntry[] = [];
	for (const item of list.items) {
		if (!isMap(item)) continue;
		const name: unknown = item.get('name');
		const secretName: unknown = item.get('secretName');
		if (typeof name === 'string') {
			entries.push({ name, secretName: typeof secretName === 'string' ? secretName : '' });
		}
	}
	return entries;
}

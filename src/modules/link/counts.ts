import { sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { LINK_KINDS, type LinkKind } from '../../notices.js';
import { links } from './schema.js';

// A link is active until Microsoft stops letting the bridge act through its account, then broken
// until its user relinks it, as the bridge bot's status names them.
const LINK_STATES = ['active', 'broken'] as const;

export type LinkState = (typeof LINK_STATES)[number];

export interface LinkCount {
	readonly state: LinkState;
	readonly kind: LinkKind;
	readonly count: number;
}

// How many links each state and kind holds, those that hold none included.
export async function fetchLinkCounts(database: DatabaseHandle): Promise<LinkCount[]> {
	const isBroken = sql<boolean>`${links.brokenAt} is not null`;
	const counted = await database.db
		.select({ kind: links.kind, isBroken, count: sql<number>`count(*)::int` })
		.from(links)
		.groupBy(links.kind, isBroken);
	const findCount = (state: LinkState, kind: LinkKind): number =>
		counted.find((row) => row.kind === kind && computeLinkState(row.isBroken) === state)?.count ??
		0;
	return LINK_STATES.flatMap((state) =>
		LINK_KINDS.map((kind) => ({ state, kind, count: findCount(state, kind) }))
	);
}

function computeLinkState(isBroken: boolean): LinkState {
	return isBroken ? 'broken' : 'active';
}

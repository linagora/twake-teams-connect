import { eq, isNotNull, sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { trace } from '../schema.js';

// Who made the changes the trace holds: the addresses of the people, each once, and whether the
// command line made any.
export interface TracePeople {
	readonly addresses: readonly string[];
	readonly commandLine: boolean;
}

// The addresses are in lowercase and in the order of their characters, whatever the database's
// collation, so that a screen that offers them lists them as the next one does.
export async function fetchTracePeople(database: DatabaseHandle): Promise<TracePeople> {
	const [people, commandLine] = await Promise.all([
		database.db
			.selectDistinct({ address: sql<string>`lower(${trace.authorEmail})` })
			.from(trace)
			.where(isNotNull(trace.authorEmail)),
		database.db
			.select({ id: trace.id })
			.from(trace)
			.where(eq(trace.authorKind, 'command-line'))
			.limit(1)
	]);
	return {
		addresses: [...new Set(people.map(({ address }) => address.toLowerCase()))].toSorted(),
		commandLine: commandLine.length > 0
	};
}

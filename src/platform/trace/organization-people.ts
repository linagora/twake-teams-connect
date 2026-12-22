import { and, eq, sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { trace } from '../schema.js';
import { makeToldAsLinagoraCondition, makeToldAsPersonCondition } from './mask.js';

// Who made the changes of an organization's trace, as the mask tells them (mask.ts): the addresses
// of the people who acted as its admin, each once, and whether any change was made by someone told
// as LINAGORA.
export interface OrganizationTracePeople {
	readonly addresses: readonly string[];
	readonly linagora: boolean;
}

// The addresses are in lowercase, so that the one person whom the trace writes in two ways is one,
// and in the order of their characters, whatever the database's collation, so that a screen that
// offers them lists them as the next one does.
export async function fetchOrganizationTracePeople(
	database: DatabaseHandle,
	organizationId: string
): Promise<OrganizationTracePeople> {
	const inOrganization = eq(trace.organizationId, organizationId);
	const [people, linagora] = await Promise.all([
		database.db
			.selectDistinct({ address: sql<string>`lower(${trace.authorEmail})` })
			.from(trace)
			.where(and(inOrganization, makeToldAsPersonCondition())),
		database.db
			.select({ id: trace.id })
			.from(trace)
			.where(and(inOrganization, makeToldAsLinagoraCondition()))
			.limit(1)
	]);
	return {
		addresses: people.map(({ address }) => address).toSorted(),
		linagora: linagora.length > 0
	};
}

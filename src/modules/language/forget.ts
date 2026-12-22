import { inArray } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import type { Allowlist } from '../link/allowlist.js';
import { personLanguages } from './schema.js';

// Postgres takes 65,535 parameters in a statement, and an allowlist that stops naming a whole
// organization leaves more people than that to forget.
const PEOPLE_PER_STATEMENT = 1_000;

export interface LanguageForgetDeps {
	readonly database: DatabaseHandle;
	readonly allowlist: Allowlist;
	readonly logger: Logger;
}

// Forgets the language kept for each person the allowlist no longer names, so that it goes with
// their links and the rest of what the bridge keeps of them (#352). It runs when the bridge starts,
// before the homeserver outbox sends any notice, as the end of the links the allowlist no longer
// allows does: the bridge reads its allowlist only then, and the platform starts it again at each
// change. A bridge that starts as being removed does not run it: it names nobody, and writes its
// last notices in the languages it last knew.
export async function forgetLanguagesTheAllowlistNoLongerNames(
	deps: LanguageForgetDeps
): Promise<void> {
	const { db } = deps.database;
	const kept = await db
		.select({ matrixUserId: personLanguages.matrixUserId })
		.from(personLanguages);
	const unnamed = kept
		.map(({ matrixUserId }) => matrixUserId)
		.filter((matrixUserId) => deps.allowlist.findUser(matrixUserId) === null);
	for (let from = 0; from < unnamed.length; from += PEOPLE_PER_STATEMENT) {
		await db
			.delete(personLanguages)
			.where(
				inArray(personLanguages.matrixUserId, unnamed.slice(from, from + PEOPLE_PER_STATEMENT))
			);
	}
	if (unnamed.length > 0) {
		deps.logger.info(
			{ people: unnamed.length },
			'languages kept for people the allowlist no longer names forgotten'
		);
	}
}

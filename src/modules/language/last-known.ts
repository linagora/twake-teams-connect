import { eq, sql } from 'drizzle-orm';

import type { Language } from '../../i18n/languages.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { personLanguages } from './schema.js';

// The language the Twake Chat server last answered for a person, or null when it never answered for
// them or answered that they chose none of the seven: either way, the bridge's language serves.
export async function fetchLastLanguage(
	database: DatabaseHandle,
	matrixUserId: string
): Promise<Language | null> {
	const [row] = await database.db
		.select({ language: personLanguages.language })
		.from(personLanguages)
		.where(eq(personLanguages.matrixUserId, matrixUserId));
	return row?.language ?? null;
}

// Keeps the server's answer for a person, which writes nothing while it is the one already kept:
// the server is asked for each notice.
export async function saveLastLanguage(
	database: DatabaseHandle,
	matrixUserId: string,
	language: Language | null
): Promise<void> {
	await database.db
		.insert(personLanguages)
		.values({ matrixUserId, language })
		.onConflictDoUpdate({
			target: personLanguages.matrixUserId,
			set: { language },
			setWhere: sql`${personLanguages.language} is distinct from excluded.language`
		});
}

import { eq } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { agreements } from '../schema.js';
import { makeAuthorColumns, type TraceAuthor } from '../trace/store.js';
import type { AgreementLanguage, AgreementText } from './text.js';

export type AgreementRow = typeof agreements.$inferSelect;

// An agreement as it is given: the text that was read and accepted online, or the paper that a person
// signed, with what they are in their organization.
export type GivenAgreement = {
	readonly position: string;
	readonly acceptedAt: Date;
} & (
	| {
			readonly form: 'online';
			readonly version: string;
			readonly language: AgreementLanguage;
			readonly text: AgreementText;
	  }
	| { readonly form: 'paper'; readonly signatory: string }
);

export async function findAgreement(
	database: DatabaseHandle,
	bridgeId: string
): Promise<AgreementRow | null> {
	const [found] = await database.db
		.select()
		.from(agreements)
		.where(eq(agreements.bridgeId, bridgeId));
	return found ?? null;
}

// Saves the agreement of a bridge that has none, or gives null for one that has it already, which
// stays as it is: of two people who accept at once, the first is kept.
export async function saveAgreement(
	database: DatabaseHandle,
	author: TraceAuthor,
	bridgeId: string,
	given: GivenAgreement
): Promise<AgreementRow | null> {
	const [saved] = await database.db
		.insert(agreements)
		.values({ bridgeId, ...given, ...makeAuthorColumns(author) })
		.onConflictDoNothing()
		.returning();
	return saved ?? null;
}

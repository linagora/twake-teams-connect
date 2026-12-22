import { pgTable, text } from 'drizzle-orm/pg-core';

import { LANGUAGES } from '../../i18n/languages.js';

// The language that the Twake Chat server last named for each person, for the bridge bot to write
// to them in when the server does not answer or names none (#352). The language is null once the
// server named one of none of the seven: that is a choice, which the bridge's language answers, and
// no silence.
export const personLanguages = pgTable('person_languages', {
	matrixUserId: text('matrix_user_id').primaryKey(),
	language: text('language', { enum: LANGUAGES })
});

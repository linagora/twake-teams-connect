import { pgTable, text } from 'drizzle-orm/pg-core';

import { LANGUAGES } from '../../i18n/languages.js';

// The language that the Twake Chat server last answered for each person, for the bridge bot to
// write to them in when the server does not answer (#352). The language is null once the server
// answered that the person chose none of the seven: that answer is kept, and is not a silence.
export const personLanguages = pgTable('person_languages', {
	matrixUserId: text('matrix_user_id').primaryKey(),
	language: text('language', { enum: LANGUAGES })
});

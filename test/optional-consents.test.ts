import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import {
	listConsentScopes,
	listConsentsHeld,
	OPTIONAL_CONSENT_SCOPES,
	OPTIONAL_CONSENTS,
	readConsentWords
} from '../src/platform/connections/optional-consents.js';
import { EDIT_SCOPES, FILE_SCOPES, PHOTO_SCOPES } from '../src/product/port.js';
import { LANGUAGES } from './harness/languages.js';

// The list of the optional permissions, which the boxes, the leg, the record and the answers all read.

describe('the optional permissions of the LINAGORA app’s grant', () => {
	it('add the permission that the bridge asks for apart, the files’, the photos’ and the edits’, and no other', () => {
		expect(OPTIONAL_CONSENT_SCOPES.files).toBe(FILE_SCOPES[0]);
		expect(OPTIONAL_CONSENT_SCOPES.photos).toBe(PHOTO_SCOPES[0]);
		expect(OPTIONAL_CONSENT_SCOPES.edits).toBe(EDIT_SCOPES[0]);
		expect(Object.keys(OPTIONAL_CONSENT_SCOPES).sort()).toEqual([...OPTIONAL_CONSENTS].sort());
	});

	it('list the words in the order of the page, the edits last', () => {
		expect(OPTIONAL_CONSENTS).toEqual(['files', 'photos', 'edits']);
	});

	it('have their texts in every language, so that a permission added to the list asks for them', () => {
		for (const language of LANGUAGES) {
			const { consents } = CATALOGUES[language].connection.optional;

			expect(Object.keys(consents).sort(), language).toEqual([...OPTIONAL_CONSENTS].sort());
			for (const word of OPTIONAL_CONSENTS) {
				const { label, name, text } = consents[word];
				expect(
					[label, name, text].every((value) => value.trim() !== ''),
					language
				).toBe(true);
			}
		}
	});

	it('are told by their words in the list’s order, once each, from the permissions that a grant holds', () => {
		expect(
			listConsentsHeld(['Chat.ReadWrite', 'User.Read', 'User.ReadBasic.All', 'Files.Read.All'])
		).toEqual(['files', 'photos', 'edits']);
		expect(listConsentsHeld(['User.Read', 'User.ReadBasic.All', 'Files.Read.All'])).toEqual([
			'files',
			'photos'
		]);
		// The sign-in's Chat.Read is no consent to edit: only Chat.ReadWrite is.
		expect(listConsentsHeld(['User.Read', 'Chat.Read'])).toEqual([]);
		expect(listConsentsHeld(['Chat.ReadWrite'])).toEqual(['edits']);
		expect(listConsentsHeld([])).toEqual([]);
		expect(listConsentsHeld(['Files.Read.All', 'Files.Read.All'])).toEqual(['files']);
	});

	it('are read from a request or a record only by the words that the list holds', () => {
		expect(readConsentWords(['edits', 'photos', 'Mail.Read.All', 'files', 'photos', ''])).toEqual([
			'files',
			'photos',
			'edits'
		]);
		// A record that a later build wrote with a word this one does not know keeps the words it knows.
		expect(readConsentWords(['files', 'calendars'])).toEqual(['files']);
		expect(listConsentScopes(['edits', 'photos', 'files'])).toEqual([
			'Chat.ReadWrite',
			'User.ReadBasic.All',
			'Files.Read.All'
		]);
	});
});

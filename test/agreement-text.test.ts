import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';

import { AGREEMENT_TEXTS, AGREEMENT_VERSION } from '../src/platform/agreement/text.js';

// A sponsor accepts a version of the text: two texts under one version would leave nobody able to say
// which one was read. A change of a word gives the text a new version, and this test its new hash.
it('gives the agreement another version when a word of it changes', () => {
	const hash = createHash('sha256').update(JSON.stringify(AGREEMENT_TEXTS)).digest('hex');

	expect({ version: AGREEMENT_VERSION, hash }).toEqual({
		version: '2026-12-30',
		hash: 'db794aee7a6cf2de35084f6dfd351d9390830a0e88ed05fdb18ad6dba8dc4c42'
	});
});

it('says the same articles in each language', () => {
	expect(AGREEMENT_TEXTS.en.articles).toHaveLength(AGREEMENT_TEXTS.fr.articles.length);
});

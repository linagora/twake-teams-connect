import { describe, expect, it } from 'vitest';

import { getAttachedFiles, type MessageAttachment } from '../src/product/graph/protocol.js';

// The attachments of a message that name one file, on a sample of the messages Graph may give back.
// No Docker: the function is pure.

const SHARE = 'https://partner-my.sharepoint.com/personal/ana/Documents';

function makeReference(id: string, name: string, contentUrl: string): MessageAttachment {
	return { id, contentType: 'reference', contentUrl, name };
}

describe('the files a message attaches', () => {
	it('are each listed once for an address that several attachments name, the first standing for it', () => {
		const url = `${SHARE}/plan.pdf`;

		expect(
			getAttachedFiles([
				makeReference('a1', 'plan.pdf', url),
				makeReference('a2', 'copie.pdf', url),
				makeReference('a3', 'autre.pdf', `${SHARE}/autre.pdf`),
				makeReference('a4', 'plan encore.pdf', url)
			])
		).toEqual([
			{ id: 'a1', name: 'plan.pdf', location: url },
			{ id: 'a3', name: 'autre.pdf', location: `${SHARE}/autre.pdf` }
		]);
	});

	it('are listed in the order of their attachments, with one attachment for each address', () => {
		const attachments = Array.from({ length: 10 }, (_, index) =>
			makeReference(`a${String(index)}`, `f${String(index)}.pdf`, `${SHARE}/f${String(index)}.pdf`)
		);

		expect(getAttachedFiles(attachments).map(({ id }) => id)).toEqual(
			attachments.map(({ id }) => id)
		);
	});

	it('leave out an attachment that is no reference or that Teams has not filled', () => {
		expect(
			getAttachedFiles([
				{ id: 'c1', contentType: 'application/vnd.microsoft.card.adaptive', name: 'card' },
				{ id: 'r1', contentType: 'reference', contentUrl: '', name: 'plan.pdf' },
				{ id: 'r2', contentType: 'reference', contentUrl: `${SHARE}/plan.pdf`, name: null },
				{ contentType: 'reference', contentUrl: `${SHARE}/plan.pdf`, name: 'plan.pdf' }
			])
		).toEqual([]);
	});
});

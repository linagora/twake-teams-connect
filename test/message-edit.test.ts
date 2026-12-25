import { describe, expect, it } from 'vitest';

import {
	NOT_THE_AUTHOR,
	checkDeletion,
	checkEdit,
	computeImageKey,
	getHostedImages,
	makeMessageEdit,
	type MessageToChange,
	type RawAttachment
} from '../src/product/graph/protocol.js';

// A test at the module, which the decision of 2026-12-22, "The tests of the texts and the formats of
// the seven languages stand at the module", allows for what the black boxes would reach only through
// a sample of every message Graph may give back: what an edit sends of the message it replaces
// (#404), which run R18 (2026-12-25) showed Graph replaces whole, and who may change a message.

const HOSTED_URL =
	'https://graph.microsoft.com/v1.0/chats/19:abc@thread.v2/messages/1798/hostedContents';

function makeMessage(
	content: string,
	attachments: readonly RawAttachment[] = [],
	contentType: 'html' | 'text' = 'html'
): Pick<MessageToChange, 'body' | 'attachments'> {
	return { body: { contentType, content }, attachments };
}

describe('the body an edit sends', () => {
	it('is the new text as a paragraph, whatever the message was, with its line breaks and its markup characters as written', () => {
		const edit = makeMessageEdit(
			makeMessage('avant\nmaintenant', [], 'text'),
			'Salut <b>& co</b>\nà bientôt'
		);

		expect(edit).toEqual({
			body: {
				contentType: 'html',
				content: '<p>Salut &lt;b&gt;&amp; co&lt;/b&gt;<br>à bientôt</p>'
			}
		});
	});

	it('sends the quote of a reply back first, its tag and its attachment as they were read', () => {
		const quote: RawAttachment = {
			id: '1798',
			contentType: 'messageReference',
			content: '{"messageId":"1798","messagePreview":"Bonjour"}',
			contentUrl: null,
			name: null
		};

		const edit = makeMessageEdit(
			makeMessage('<attachment id="1798"></attachment><p>avant</p>', [quote]),
			'après'
		);

		expect(edit).toEqual({
			body: {
				contentType: 'html',
				content: '<attachment id="1798"></attachment><p>après</p>'
			},
			attachments: [quote]
		});
	});

	it('sends the images back after the text, each tag as it was read, where an edit of the text alone loses them', () => {
		const first = `${HOSTED_URL}/AbC_d-1/$value`;
		const second = `${HOSTED_URL}/Ef2-gH_/$value`;
		const body = [
			'<p>avant</p>',
			`<p><span><img src="${first}" width="32" height="32" alt="a &amp; b"></span></p>`,
			`<p><img src="${second}"></p>`
		].join('');

		const edit = makeMessageEdit(makeMessage(body), 'après');

		expect(edit).toEqual({
			body: {
				contentType: 'html',
				content: `<p>après</p><img src="${first}" width="32" height="32" alt="a &amp; b"><img src="${second}">`
			}
		});
	});

	it('takes the caption of an image away when the text is empty, and keeps the image', () => {
		const src = `${HOSTED_URL}/AbC_d-1/$value`;

		const edit = makeMessageEdit(makeMessage(`<p>avant</p><img src="${src}">`), '');

		expect(edit.body.content).toBe(`<img src="${src}">`);
	});

	it('sends back the tag of an image of another site too, as read, in the order of the body, where an edit of the text alone loses it', () => {
		const hosted = `${HOSTED_URL}/AbC_d-1/$value`;
		const body = [
			'<p>avant</p>',
			'<img src="https://example.org/photo.gif" alt="un GIF">',
			`<img src="${hosted}" width="32">`
		].join('');

		const edit = makeMessageEdit(makeMessage(body), 'après');

		expect(edit.body.content).toBe(
			`<p>après</p><img src="https://example.org/photo.gif" alt="un GIF"><img src="${hosted}" width="32">`
		);
	});

	it('sends the tags of the other attachments back last, with every attachment as read, where Teams puts a file', () => {
		const file: RawAttachment = {
			id: 'F1',
			contentType: 'reference',
			contentUrl: 'https://example.sharepoint.com/y.pdf',
			name: 'y.pdf'
		};

		const edit = makeMessageEdit(
			makeMessage('<p>avant</p><attachment id="F1"></attachment>', [file]),
			'après'
		);

		expect(edit).toEqual({
			body: { contentType: 'html', content: '<p>après</p><attachment id="F1"></attachment>' },
			attachments: [file]
		});
	});

	it('sends no attachments for a message that has none', () => {
		expect(makeMessageEdit(makeMessage('<p>avant</p>'), 'après')).not.toHaveProperty('attachments');
	});
});

describe('who may change a message', () => {
	const account = { tenantId: 'tenant', teamsUserId: 'AAAA-1111' };

	function makeRead(overrides: Partial<MessageToChange>): MessageToChange {
		return {
			senderId: 'aaaa-1111',
			isDeleted: false,
			body: { contentType: 'html', content: '<p>x</p>' },
			attachments: [],
			...overrides
		};
	}

	it('goes on for the account that wrote it, whatever the case of its id', () => {
		expect(checkEdit(makeRead({}), account)).toBeNull();
		expect(checkDeletion(makeRead({}), account)).toBeNull();
	});

	it('refuses an edit and a deletion of a message another account wrote, or none, before any call', () => {
		for (const senderId of ['bbbb-2222', null]) {
			expect(checkEdit(makeRead({ senderId }), account)).toEqual(NOT_THE_AUTHOR);
			expect(checkDeletion(makeRead({ senderId }), account)).toEqual(NOT_THE_AUTHOR);
		}
		expect(NOT_THE_AUTHOR).toEqual({ ok: false, failure: 'REFUSED', isForbidden: true });
	});

	it('finds nothing to edit in a message deleted in Teams, and a deletion of it done, whoever wrote it', () => {
		for (const senderId of ['aaaa-1111', 'bbbb-2222']) {
			const read = makeRead({ senderId, isDeleted: true });

			expect(checkEdit(read, account)).toEqual({ ok: false, failure: 'NOT_FOUND' });
			expect(checkDeletion(read, account)).toBe('done');
		}
	});
});

// The id of a hosted content as Graph gave nine of them (the run of 2026-12-25 that followed R18,
// 23:32 Paris time), with as many `x_` after `id=` as the message had edits that sent the image's
// tag back, whose base64 is padded or not by the length of what it encodes.
function makeHostedId(editCount: number): string {
	return makeHostedIdOf('0-weu-d1-5a6e0b1c7d8e4f2a9b3c4d5e6f708192', editCount);
}

function makeHostedIdOf(object: string, editCount: number): string {
	const prefix = 'x_'.repeat(editCount + 1);
	const text = `id=${prefix}${object},type=1,url=https://as-prod.asyncgw.teams.microsoft.com/v1/objects/${object}/views/imgo`;
	return Buffer.from(text, 'utf8').toString('base64');
}

describe('the key of an image', () => {
	it('is the id of an image that no edit changed, as it came, so that what the bridge recorded before stays right', () => {
		const id = makeHostedId(0);

		expect(computeImageKey(id)).toBe(id);
	});

	it('stays the same through the edits of its message, each of which adds an x_ to its id, whether the base64 is padded or not', () => {
		const first = makeHostedId(0);
		const ids = [1, 2, 3, 4, 5, 6].map(makeHostedId);

		expect(ids.map(computeImageKey)).toEqual(ids.map(() => first));
		// The ids of the run: some end with `=`, some with `==`, some with neither.
		expect(
			new Set([first, ...ids].map((id) => id.length % 4 === 0 && id.match(/=*$/)?.[0]))
		).toEqual(new Set(['', '=', '==']));
	});

	it('is the id itself for a form it does not know, which reads an edited image as a new one, as before', () => {
		const withoutPrefix = Buffer.from('id=0-weu-d1-5a6e,type=1', 'utf8').toString('base64');

		for (const id of ['AbC_d-1', 'not base64 at all', withoutPrefix, '']) {
			expect(computeImageKey(id)).toBe(id);
		}
	});

	it('is given with the id of each image a body shows, in the order of the body', () => {
		const first = makeHostedId(0);
		const second = makeHostedIdOf('0-weu-d2-9f8e7d6c5b4a39281706f5e4d3c2b1a0', 2);
		const secondKey = makeHostedIdOf('0-weu-d2-9f8e7d6c5b4a39281706f5e4d3c2b1a0', 0);
		const body = {
			contentType: 'html',
			content: [
				`<p>Deux images</p><img src="${HOSTED_URL}/${encodeURIComponent(first)}/$value" width="32">`,
				`<img src="${HOSTED_URL}/${encodeURIComponent(second)}/$value" height="16">`,
				'<img src="https://example.org/photo.gif">'
			].join('')
		} as const;

		expect(getHostedImages(body)).toEqual([
			{ id: first, key: first, width: 32, height: null },
			{ id: second, key: secondKey, width: null, height: 16 }
		]);
	});

	it('is one image when a body holds two tags of one object, whatever the prefix of each, where the room would show it twice', () => {
		const first = makeHostedId(1);
		const again = makeHostedId(3);
		const body = {
			contentType: 'html',
			content: [
				`<img src="${HOSTED_URL}/${encodeURIComponent(first)}/$value" width="32">`,
				`<img src="${HOSTED_URL}/${encodeURIComponent(again)}/$value" width="48">`
			].join('')
		} as const;

		expect(getHostedImages(body)).toEqual([
			{ id: first, key: makeHostedId(0), width: 32, height: null }
		]);
	});
});

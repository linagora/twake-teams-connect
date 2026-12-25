import { describe, expect, it } from 'vitest';

import { findOutgoingEdit } from '../src/homeserver/events.js';

// A test at the module, which the decision of 2026-12-22, "The tests of the texts and the formats of
// the seven languages stand at the module", allows for what the black boxes reach only through every
// shape of the events a Matrix client sends: what an edit of a message carries to Teams (#404).

describe('the edit of a Matrix message that the bridge carries', () => {
	const sender = '@abe:example.org';

	function makeEditEvent(content: Record<string, unknown>): {
		readonly type: string;
		readonly sender: string;
		readonly content: Record<string, unknown>;
		readonly redacts?: string;
	} {
		return { type: 'm.room.message', sender, content };
	}

	it('names the event it replaces and the text it gives it', () => {
		const edit = findOutgoingEdit(
			makeEditEvent({
				msgtype: 'm.text',
				body: '* après',
				'm.new_content': { msgtype: 'm.text', body: 'après' },
				'm.relates_to': { rel_type: 'm.replace', event_id: '$first' }
			})
		);

		expect(edit).toEqual({
			replaces: '$first',
			content: { kind: 'text', text: 'après', inReplyTo: null }
		});
	});

	it('gives an emote its text and an image its caption, as a message of those types does', () => {
		const emote = findOutgoingEdit(
			makeEditEvent({
				msgtype: 'm.emote',
				body: '* salue',
				'm.new_content': { msgtype: 'm.emote', body: 'salue' },
				'm.relates_to': { rel_type: 'm.replace', event_id: '$emote' }
			})
		);
		const image = findOutgoingEdit(
			makeEditEvent({
				msgtype: 'm.image',
				body: '* Une légende',
				'm.new_content': {
					msgtype: 'm.image',
					body: 'Une légende',
					filename: 'photo.png',
					url: 'mxc://example.org/photo',
					info: { mimetype: 'image/png', size: 12 }
				},
				'm.relates_to': { rel_type: 'm.replace', event_id: '$image' }
			})
		);

		expect(emote?.content).toEqual({ kind: 'emote', text: 'salue', inReplyTo: null });
		expect(image?.content).toMatchObject({ kind: 'image', caption: 'Une légende' });
	});

	it('is none for a message that is no edit, for an edit that holds no new content, and for one a redaction emptied', () => {
		expect(findOutgoingEdit(makeEditEvent({ msgtype: 'm.text', body: 'Bonjour' }))).toBeNull();
		expect(
			findOutgoingEdit(
				makeEditEvent({
					msgtype: 'm.text',
					body: '* après',
					'm.relates_to': { rel_type: 'm.replace', event_id: '$first' }
				})
			)
		).toBeNull();
		expect(findOutgoingEdit(makeEditEvent({}))).toBeNull();
	});
});

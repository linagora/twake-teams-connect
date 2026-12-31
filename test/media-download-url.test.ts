import { describe, expect, it } from 'vitest';

import { makeMediaDownloadUrl } from '../src/homeserver/gateway.js';

const HOMESERVER_URL = 'http://synapse.internal:8008';
const MEDIA_PATH = '/_matrix/client/v1/media/download/';

describe('the download address of an mxc URI', () => {
	it.each([
		['mxc://twake.test/AbC_123-x', 'twake.test/AbC_123-x'],
		['mxc://hs1.example.org:8448/media-id', 'hs1.example.org%3A8448/media-id'],
		['mxc://[::1]:8448/media', '%5B%3A%3A1%5D%3A8448/media']
	])('is the homeserver’s media path for %s', (contentUri, path) => {
		expect(makeMediaDownloadUrl({ homeserverUrl: HOMESERVER_URL }, contentUri)).toBe(
			`${HOMESERVER_URL}${MEDIA_PATH}${path}`
		);
	});

	it.each([
		'mxc://../config',
		'mxc://./x',
		'mxc://.../x',
		'mxc://..:8448/config',
		'mxc://a/..',
		'mxc://a/../config',
		'mxc://a/b/c',
		'mxc://a/',
		'mxc:///x',
		'mxc://a b/x',
		'mxc://a.b/%2e%2e',
		'https://a.b/x'
	])('is none for %s', (contentUri) => {
		expect(makeMediaDownloadUrl({ homeserverUrl: HOMESERVER_URL }, contentUri)).toBeNull();
	});

	it('stays under the media path, whatever dots a server name holds', () => {
		for (const serverName of ['a', 'a.b', 'a..b', '-.-', '.a', 'a.', '.', '..', '...']) {
			const url = makeMediaDownloadUrl({ homeserverUrl: HOMESERVER_URL }, `mxc://${serverName}/id`);
			if (url !== null) expect(new URL(url).pathname.startsWith(MEDIA_PATH)).toBe(true);
		}
	});
});

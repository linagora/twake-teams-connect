import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform } from './harness/platform.js';

describe("the platform's settings of the addresses that follow an organization", () => {
	let workplace: FakeWorkplace;

	beforeAll(async () => {
		workplace = await startFakeWorkplace(new Map());
	}, 120_000);

	afterAll(async () => {
		await workplace?.close();
	});

	// The platform names the setting and what is wrong with it, never its value.
	it.each([
		{
			refused: 'a homeserver pattern that names a placeholder it does not know',
			key: 'ORGANIZATIONS_HOMESERVER_URL_PATTERN',
			value: 'http://{region}.example.test',
			problem: 'Names {region}, which is none of {organization} and {domain}'
		},
		{
			refused: 'a Twake Chat pattern that is no address once filled in',
			key: 'ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN',
			value: 'chat-{organization}',
			problem: 'Not an http(s) URL once filled in'
		}
	])(
		'stops at startup on $refused',
		async ({ key, value, problem }) => {
			await expect(
				startPlatform(inject('postgresAdminUrl'), workplace, { settings: { [key]: value } })
			).rejects.toThrow(`"key":"${key}","problem":"${problem}"`);
		},
		120_000
	);

	it('starts with patterns that name the organization and its domain', async () => {
		const platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				ORGANIZATIONS_HOMESERVER_URL_PATTERN:
					'http://chat-org-{organization}-twake-synapse.saas-a.svc:8008',
				ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN: 'https://chat-{organization}.{domain}'
			}
		});

		expect(await platform.stop()).toEqual([]);
	}, 120_000);
});

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import AjvDraft04 from 'ajv-draft-04';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { findInvalidSettingsInLog } from './harness/notification-service.js';
import { runBinaryCommand, type ServiceEnv } from './harness/service-process.js';

const COMMAND = 'src/notification-service/teams-app-package-cli.ts';
// Microsoft's JSON schemas of manifest 1.17 and of its language files, as
// https://developer.microsoft.com/json-schemas/teams/v1.17/MicrosoftTeams.schema.json served the
// first on 2026-12-17 and MicrosoftTeams.Localization.schema.json, beside it, the second on
// 2026-12-26.
const MANIFEST_SCHEMA = new URL('./teams-app/MicrosoftTeams.schema.v1.17.json', import.meta.url);
const LANGUAGE_FILE_SCHEMA = new URL(
	'./teams-app/MicrosoftTeams.Localization.schema.v1.17.json',
	import.meta.url
);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// The PNG colour types whose pixels carry an alpha channel: grey and alpha, and RGBA.
const PNG_ALPHA_COLOUR_TYPES = [4, 6];

const execFileAsync = promisify(execFile);

// A Microsoft Entra app's client id, in capitals as the tenant admin may copy it.
const CLIENT_ID = '0F5A7D2E-3B1C-4E8F-9A6D-2C4B8E1F7A39';
const SETTINGS: ServiceEnv = {
	MICROSOFT_CLIENT_ID: CLIENT_ID,
	TWAKE_CHAT_URL: 'https://chat.example.test',
	TEAMS_TAB_CONTENT_URL: 'https://chat.example.test/?teams',
	TEAMS_APP_PRIVACY_URL: 'https://example.test/privacy',
	TEAMS_APP_TERMS_URL: 'https://example.test/terms'
};

// The package's other files, which its manifest names.
const filesOfManifest = z.object({
	icons: z.object({ color: z.string(), outline: z.string() }),
	localizationInfo: z.object({
		additionalLanguages: z.array(z.object({ languageTag: z.string(), file: z.string() }))
	})
});

interface TeamsAppPackage {
	readonly names: readonly string[];
	readonly manifest: unknown;
	// The language files, by the language each is for.
	readonly languageFiles: Readonly<Record<string, unknown>>;
	readonly icons: { readonly color: Buffer; readonly outline: Buffer };
}

interface PngHeader {
	readonly width: number;
	readonly height: number;
	readonly alpha: boolean;
}

describe('the Teams app package', () => {
	it('holds, at its root, a manifest and a French language file that Microsoft’s schemas of manifest 1.17 accept, and its two icons', async () => {
		const { names, manifest, languageFiles, icons } = await writeAndOpenPackage(SETTINGS);

		expect([...names].sort()).toEqual(['color.png', 'fr.json', 'manifest.json', 'outline.png']);
		expect(await listSchemaErrors(MANIFEST_SCHEMA, manifest)).toEqual([]);
		expect(Object.keys(languageFiles)).toEqual(['fr']);
		expect(await listSchemaErrors(LANGUAGE_FILE_SCHEMA, languageFiles['fr'])).toEqual([]);
		expect(readPngHeader(icons.color)).toMatchObject({ width: 192, height: 192 });
		expect(readPngHeader(icons.outline)).toEqual({ width: 32, height: 32, alpha: true });
	});

	// Teams shows a person the texts of their language's file, and the manifest's, in its default
	// language, where the package has none (App localization, updated 2026-07-23, read 2026-12-26).
	it('declares a type for each activity notification that the service sends, a new message and a new invitation, with a text that takes the sender’s name, and gives every text in English in the manifest and in French in the language file', async () => {
		const { manifest, languageFiles } = await writeAndOpenPackage(SETTINGS);

		expect(manifest).toMatchObject({
			localizationInfo: {
				defaultLanguageTag: 'en',
				additionalLanguages: [{ languageTag: 'fr', file: 'fr.json' }]
			},
			name: { short: 'Twake Chat', full: 'Twake Chat' },
			description: {
				short: 'Your Twake Chat conversations, in Teams',
				full: 'Twake Chat in a tab of Teams: your Twake Chat conversations, and a notification in the activity feed of Teams when someone writes to you or invites you.'
			},
			staticTabs: [{ name: 'Chats' }],
			activities: {
				activityTypes: [
					{
						type: 'newMessage',
						description: 'New messages in Twake Chat',
						templateText: '{sender} wrote to you in Twake Chat'
					},
					{
						type: 'newInvitation',
						description: 'New invitations in Twake Chat',
						templateText: '{sender} invites you in Twake Chat'
					}
				]
			}
		});
		expect(languageFiles['fr']).toEqual({
			$schema:
				'https://developer.microsoft.com/json-schemas/teams/v1.17/MicrosoftTeams.Localization.schema.json',
			'name.short': 'Twake Chat',
			'name.full': 'Twake Chat',
			'description.short': 'Vos discussions Twake Chat, dans Teams',
			'description.full':
				'Twake Chat dans un onglet de Teams : vos discussions Twake Chat, et une notification dans l’activité de Teams quand on vous écrit ou vous invite.',
			'staticTabs[0].name': 'Discussions',
			'activities.activityTypes[0].description': 'Nouveaux messages dans Twake Chat',
			'activities.activityTypes[0].templateText': '{sender} vous a écrit dans Twake Chat',
			'activities.activityTypes[1].description': 'Nouvelles invitations dans Twake Chat',
			'activities.activityTypes[1].templateText': '{sender} vous invite dans Twake Chat'
		});
	});

	it('declares one personal tab on the Twake Chat web client, its host, its single sign-on and the permission to send activity notifications, from its settings', async () => {
		const { manifest } = await writeAndOpenPackage({
			...SETTINGS,
			TEAMS_TAB_ENTITY_ID: 'discussions',
			TEAMS_APP_VERSION: '1.4.0'
		});

		expect(Object.keys(z.record(z.string(), z.unknown()).parse(manifest)).sort()).toEqual([
			'$schema',
			'accentColor',
			'activities',
			'authorization',
			'description',
			'developer',
			'icons',
			'id',
			'localizationInfo',
			'manifestVersion',
			'name',
			'staticTabs',
			'validDomains',
			'version',
			'webApplicationInfo'
		]);
		expect(manifest).toMatchObject({
			$schema:
				'https://developer.microsoft.com/json-schemas/teams/v1.17/MicrosoftTeams.schema.json',
			manifestVersion: '1.17',
			version: '1.4.0',
			id: '0f5a7d2e-3b1c-4e8f-9a6d-2c4b8e1f7a39',
			developer: {
				name: 'LINAGORA',
				websiteUrl: 'https://github.com/linagora/twake-teams-connect',
				privacyUrl: 'https://example.test/privacy',
				termsOfUseUrl: 'https://example.test/terms'
			},
			name: { short: 'Twake Chat' },
			staticTabs: [
				{
					entityId: 'discussions',
					contentUrl: 'https://chat.example.test/?teams',
					scopes: ['personal']
				}
			],
			validDomains: ['chat.example.test'],
			webApplicationInfo: {
				id: '0f5a7d2e-3b1c-4e8f-9a6d-2c4b8e1f7a39',
				resource: 'api://chat.example.test/0f5a7d2e-3b1c-4e8f-9a6d-2c4b8e1f7a39'
			},
			authorization: {
				permissions: {
					resourceSpecific: [{ name: 'TeamsActivity.Send.User', type: 'Application' }]
				}
			}
		});
	});

	it('writes the same bytes from the same settings, in any time zone', async () => {
		// A day apart at any time: a zip that took the current time would date its files differently.
		const [first, second] = await Promise.all([
			runBinaryCommand(COMMAND, { ...SETTINGS, TZ: 'Pacific/Kiritimati' }),
			runBinaryCommand(COMMAND, { ...SETTINGS, TZ: 'Pacific/Pago_Pago' })
		]);

		expect([first.exitCode, second.exitCode]).toEqual([0, 0]);
		expect(digest(second.stdout)).toBe(digest(first.stdout));
	});

	it('names every setting that Teams would refuse, and writes no package', async () => {
		const result = await runBinaryCommand(COMMAND, {
			MICROSOFT_CLIENT_ID: 'not a client id',
			TWAKE_CHAT_URL: 'https://chat.example.test',
			TEAMS_TAB_CONTENT_URL: 'http://chat.example.test/?teams',
			TEAMS_TAB_ENTITY_ID: 'x'.repeat(65),
			TEAMS_APP_VERSION: 'v2',
			TEAMS_APP_TERMS_URL: 'https://example.test/terms'
		});

		expect(result.exitCode).toBe(1);
		expect(result.stdout.length).toBe(0);
		expect(findInvalidSettingsInLog(result.stderr)?.map((setting) => setting.key)).toEqual([
			'MICROSOFT_CLIENT_ID',
			'TEAMS_APP_PRIVACY_URL',
			'TEAMS_APP_VERSION',
			'TEAMS_TAB_CONTENT_URL',
			'TEAMS_TAB_ENTITY_ID'
		]);
	});

	it('names the Twake Chat web client’s URL when it is not one, and writes no package', async () => {
		const result = await runBinaryCommand(COMMAND, {
			...SETTINGS,
			TWAKE_CHAT_URL: 'chat.example.test'
		});

		expect(result.exitCode).toBe(1);
		expect(result.stdout.length).toBe(0);
		expect(findInvalidSettingsInLog(result.stderr)?.map((setting) => setting.key)).toEqual([
			'TWAKE_CHAT_URL'
		]);
	});

	it.each([
		['on another origin than the Twake Chat web client’s', 'https://other.example.test/?teams'],
		['with a port', 'https://chat.example.test:8443/?teams']
	])('refuses a tab %s, and writes no package', async (_case, contentUrl) => {
		const result = await runBinaryCommand(COMMAND, {
			...SETTINGS,
			TEAMS_TAB_CONTENT_URL: contentUrl
		});

		expect(result.exitCode).toBe(1);
		expect(result.stdout.length).toBe(0);
		expect(findInvalidSettingsInLog(result.stderr)?.map((setting) => setting.key)).toEqual([
			'TEAMS_TAB_CONTENT_URL'
		]);
	});
});

// Runs the command with these settings, and opens the zip it wrote with unzip, a reader of its own.
async function writeAndOpenPackage(settings: ServiceEnv): Promise<TeamsAppPackage> {
	const result = await runBinaryCommand(COMMAND, settings);
	expect(result.exitCode, result.stderr.join('\n')).toBe(0);
	const folder = await mkdtemp(join(tmpdir(), 'teams-app-package-'));
	try {
		const file = join(folder, 'package.zip');
		await writeFile(file, result.stdout);
		const { stdout: integrity } = await execFileAsync('unzip', ['-tq', file]);
		expect(integrity).toMatch(/^No errors detected/u);
		const { stdout: list } = await execFileAsync('unzip', ['-Z1', file]);
		const manifest = await readJsonEntry(file, 'manifest.json');
		const { icons, localizationInfo } = filesOfManifest.parse(manifest);
		const languageFiles = await Promise.all(
			localizationInfo.additionalLanguages.map(
				async (language) =>
					[language.languageTag, await readJsonEntry(file, language.file)] as const
			)
		);
		return {
			names: list.trim().split('\n'),
			manifest,
			languageFiles: Object.fromEntries(languageFiles),
			icons: {
				color: await readEntry(file, icons.color),
				outline: await readEntry(file, icons.outline)
			}
		};
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

async function readEntry(file: string, name: string): Promise<Buffer> {
	const { stdout } = await execFileAsync('unzip', ['-p', file, name], { encoding: 'buffer' });
	return stdout;
}

async function readJsonEntry(file: string, name: string): Promise<unknown> {
	return JSON.parse(String(await readEntry(file, name)));
}

function digest(bytes: Buffer): string {
	return createHash('sha256').update(bytes).digest('hex');
}

// The errors of one of Microsoft's schemas for this document, none when it accepts it.
async function listSchemaErrors(schema: URL, document: unknown): Promise<readonly unknown[]> {
	// Microsoft's schemas leave out the `type` of a few objects, which Ajv's strict mode would log,
	// and name the keys of a language file by patterns with a bracket that a Unicode one escapes.
	const ajv = new AjvDraft04.default({
		allErrors: true,
		strictTypes: false,
		unicodeRegExp: false
	});
	// Each schema checks one string as a URI: the document's own `$schema`.
	ajv.addFormat('uri', (value: string) => URL.canParse(value));
	const validate = ajv.compile(JSON.parse(await readFile(schema, 'utf8')));
	return validate(document) ? [] : (validate.errors ?? []);
}

function readPngHeader(png: Buffer): PngHeader {
	expect(png.subarray(0, PNG_SIGNATURE.length)).toEqual(PNG_SIGNATURE);
	// The IHDR chunk comes first: its width, its height, its bit depth, then its colour type.
	const colourType = png.readUInt8(25);
	return {
		width: png.readUInt32BE(16),
		height: png.readUInt32BE(20),
		alpha: PNG_ALPHA_COLOUR_TYPES.includes(colourType)
	};
}

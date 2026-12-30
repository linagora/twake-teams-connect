import { strToU8, zipSync } from 'fflate';

import type { TeamsAppPackageSettings } from './config.js';
import {
	ACTIVITY_TYPES,
	type ActivityType,
	type TeamsAppLanguage
} from './product/activity-types.js';
import { makeTeamsStoreDescription, type TeamsAppDescription } from './teams-store-description.js';

// The version of the manifest that the tab prototype's runs of 2026-12-15 and 2026-12-16 uploaded,
// installed and opened.
const MANIFEST_VERSION = '1.17';
const MANIFEST_SCHEMA = `https://developer.microsoft.com/json-schemas/teams/v${MANIFEST_VERSION}/MicrosoftTeams.schema.json`;
// "The version number must be the same in the app manifest file schema and additional languages app
// manifest schema." (Teams Store validation guidelines, updated 2026-10-23, read 2026-12-26).
// Microsoft's app validation tool warns about a language file's schema whose address lacks "en-us",
// though both addresses serve the same file (run of 2026-12-30).
const LANGUAGE_FILE_SCHEMA = `https://developer.microsoft.com/en-us/json-schemas/teams/v${MANIFEST_VERSION}/MicrosoftTeams.Localization.schema.json`;
// It lets the notification service send an activity notification to each Teams colleague for whom
// the Teams app is installed, and is "always consented to upon installation" (Microsoft's page
// resource-specific-consent, updated 2026-12-08, read 2026-12-15).
const ACTIVITY_PERMISSION = 'TeamsActivity.Send.User';
// The start of the Twake Chat logo's gradient.
const ACCENT_COLOR = '#8135FE';
// Each file of the package carries this time, the earliest a zip holds, so that the same settings
// write the same bytes.
const FILE_TIME = new Date(1980, 0, 1);

export const ICON_FILES = { color: 'color.png', outline: 'outline.png' } as const;
const FRENCH_FILE = 'fr.json';

const APP_NAME = { short: 'Twake Chat', full: 'Twake Chat' } as const;

interface TeamsAppTexts {
	// A home tenant's own, whose people know their organization's Twake Chat.
	readonly description: TeamsAppDescription;
	readonly tabName: string;
}

const TEXTS: Readonly<Record<TeamsAppLanguage, TeamsAppTexts>> = {
	en: {
		description: {
			short: 'Your Twake Chat conversations, in Teams',
			full: 'Twake Chat in a tab of Teams: your Twake Chat conversations, and a notification in the activity feed of Teams when someone writes to you or invites you.'
		},
		tabName: 'Chats'
	},
	fr: {
		description: {
			short: 'Vos discussions Twake Chat, dans Teams',
			full: 'Twake Chat dans un onglet de Teams : vos discussions Twake Chat, et une notification dans l’activité de Teams quand on vous écrit ou vous invite.'
		},
		tabName: 'Discussions'
	}
};

export interface TeamsAppIcons {
	readonly color: Uint8Array;
	readonly outline: Uint8Array;
}

interface TeamsAppManifest {
	readonly $schema: string;
	readonly manifestVersion: string;
	readonly version: string;
	readonly id: string;
	readonly developer: {
		readonly name: string;
		readonly websiteUrl: string;
		readonly privacyUrl: string;
		readonly termsOfUseUrl: string;
	};
	readonly localizationInfo: {
		readonly defaultLanguageTag: TeamsAppLanguage;
		readonly additionalLanguages: readonly {
			readonly languageTag: TeamsAppLanguage;
			readonly file: string;
		}[];
	};
	readonly name: typeof APP_NAME;
	readonly description: TeamsAppDescription;
	readonly icons: typeof ICON_FILES;
	readonly accentColor: string;
	readonly staticTabs: readonly {
		readonly entityId: string;
		readonly name: string;
		readonly contentUrl: string;
		readonly scopes: readonly ['personal'];
	}[];
	readonly activities: {
		readonly activityTypes: readonly {
			readonly type: ActivityType;
			readonly description: string;
			readonly templateText: string;
		}[];
	};
	readonly validDomains: readonly string[];
	readonly webApplicationInfo: { readonly id: string; readonly resource: string };
	readonly authorization: {
		readonly permissions: {
			readonly resourceSpecific: readonly { readonly name: string; readonly type: 'Application' }[];
		};
	};
	readonly defaultBlockUntilAdminAction?: true;
	readonly publisherDocsUrl?: string;
}

// The Microsoft Entra app's Application ID URI that Teams' single sign-on asks for: the domain the
// tab is served from, in lowercase, then the app's client id (Microsoft's page tab-sso-register-aad,
// updated 2026-11-03, read 2026-12-17).
export function makeApplicationIdUri(settings: TeamsAppPackageSettings): string {
	return `api://${settings.tab.domain}/${settings.clientId}`;
}

function makeDescription(
	language: TeamsAppLanguage,
	{ storePages }: TeamsAppPackageSettings
): TeamsAppDescription {
	return storePages === null
		? TEXTS[language].description
		: makeTeamsStoreDescription(language, storePages);
}

function makeTeamsAppManifest(settings: TeamsAppPackageSettings): TeamsAppManifest {
	const { storePages } = settings;
	return {
		$schema: MANIFEST_SCHEMA,
		manifestVersion: MANIFEST_VERSION,
		version: settings.version,
		id: settings.clientId,
		developer: {
			name: 'LINAGORA',
			websiteUrl: storePages?.supportUrl ?? 'https://github.com/linagora/twake-teams-connect',
			privacyUrl: settings.privacyUrl,
			termsOfUseUrl: settings.termsOfUseUrl
		},
		localizationInfo: {
			defaultLanguageTag: 'en',
			additionalLanguages: [{ languageTag: 'fr', file: FRENCH_FILE }]
		},
		name: APP_NAME,
		description: makeDescription('en', settings),
		icons: ICON_FILES,
		accentColor: ACCENT_COLOR,
		staticTabs: [
			{
				entityId: settings.tab.entityId,
				name: TEXTS.en.tabName,
				contentUrl: settings.tab.contentUrl,
				scopes: ['personal']
			}
		],
		activities: { activityTypes: ACTIVITY_TYPES.map(({ type, texts }) => ({ type, ...texts.en })) },
		validDomains: [settings.tab.domain],
		webApplicationInfo: { id: settings.clientId, resource: makeApplicationIdUri(settings) },
		authorization: {
			permissions: { resourceSpecific: [{ name: ACTIVITY_PERMISSION, type: 'Application' }] }
		},
		// The tab serves a tenant only once the tenant registry holds it: until an administrator allows
		// the Store's app there, the Teams admin center shows it "Blocked by publisher". Microsoft
		// blocks no app of an org catalog this way (Configure default options for your app, updated
		// 2026-08-14, read 2026-12-26).
		...(storePages === null
			? {}
			: { defaultBlockUntilAdminAction: true, publisherDocsUrl: storePages.adminGuideUrl })
	};
}

// Each text of the manifest in French, named by its place there, as a language file holds it (App
// localization, updated 2026-07-23, read 2026-12-26).
function makeFrenchFile(settings: TeamsAppPackageSettings): Readonly<Record<string, string>> {
	const description = makeDescription('fr', settings);
	const activityTypes = ACTIVITY_TYPES.flatMap(
		({ texts }, index) =>
			[
				[`activities.activityTypes[${index}].description`, texts.fr.description],
				[`activities.activityTypes[${index}].templateText`, texts.fr.templateText]
			] as const
	);
	return {
		$schema: LANGUAGE_FILE_SCHEMA,
		'name.short': APP_NAME.short,
		'name.full': APP_NAME.full,
		'description.short': description.short,
		'description.full': description.full,
		'staticTabs[0].name': TEXTS.fr.tabName,
		...Object.fromEntries(activityTypes)
	};
}

function makeJsonFile(content: object): Uint8Array {
	return strToU8(`${JSON.stringify(content, null, 2)}\n`);
}

// The zip a tenant admin uploads to the org catalog, or LINAGORA submits to the Teams Store: the
// manifest, its French texts and the two icons, at its root.
export function makeTeamsAppPackage(
	settings: TeamsAppPackageSettings,
	icons: TeamsAppIcons
): Uint8Array {
	return zipSync(
		{
			'manifest.json': makeJsonFile(makeTeamsAppManifest(settings)),
			[FRENCH_FILE]: makeJsonFile(makeFrenchFile(settings)),
			[ICON_FILES.color]: icons.color,
			[ICON_FILES.outline]: icons.outline
		},
		{ mtime: FILE_TIME }
	);
}

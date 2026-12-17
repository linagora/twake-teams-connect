import { strToU8, zipSync } from 'fflate';

import type { TeamsAppPackageSettings } from './config.js';

// The version of the manifest that the tab prototype's runs of 2026-12-15 and 2026-12-16 uploaded,
// installed and opened.
const MANIFEST_VERSION = '1.17';
const MANIFEST_SCHEMA = `https://developer.microsoft.com/json-schemas/teams/v${MANIFEST_VERSION}/MicrosoftTeams.schema.json`;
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
	readonly name: { readonly short: string; readonly full: string };
	readonly description: { readonly short: string; readonly full: string };
	readonly icons: typeof ICON_FILES;
	readonly accentColor: string;
	readonly staticTabs: readonly {
		readonly entityId: string;
		readonly name: string;
		readonly contentUrl: string;
		readonly scopes: readonly ['personal'];
	}[];
	readonly validDomains: readonly string[];
	readonly webApplicationInfo: { readonly id: string; readonly resource: string };
	readonly authorization: {
		readonly permissions: {
			readonly resourceSpecific: readonly { readonly name: string; readonly type: 'Application' }[];
		};
	};
}

// The Microsoft Entra app's Application ID URI that Teams' single sign-on asks for: the domain the
// tab is served from, in lowercase, then the app's client id (Microsoft's page tab-sso-register-aad,
// updated 2026-11-03, read 2026-12-17).
export function makeApplicationIdUri(settings: TeamsAppPackageSettings): string {
	return `api://${settings.tab.domain}/${settings.clientId}`;
}

function makeTeamsAppManifest(settings: TeamsAppPackageSettings): TeamsAppManifest {
	return {
		$schema: MANIFEST_SCHEMA,
		manifestVersion: MANIFEST_VERSION,
		version: settings.version,
		id: settings.clientId,
		developer: {
			name: 'LINAGORA',
			websiteUrl: 'https://github.com/linagora/twake-teams-connect',
			privacyUrl: settings.privacyUrl,
			termsOfUseUrl: settings.termsOfUseUrl
		},
		name: { short: 'Twake Chat', full: 'Twake Chat' },
		description: {
			short: 'Vos discussions Twake Chat, dans Teams',
			full: 'Twake Chat dans un onglet de Teams : vos discussions Twake Chat, et une notification dans l’activité de Teams quand on vous écrit ou vous invite.'
		},
		icons: ICON_FILES,
		accentColor: ACCENT_COLOR,
		staticTabs: [
			{
				entityId: settings.tab.entityId,
				name: 'Discussions',
				contentUrl: settings.tab.contentUrl,
				scopes: ['personal']
			}
		],
		validDomains: [settings.tab.domain],
		webApplicationInfo: { id: settings.clientId, resource: makeApplicationIdUri(settings) },
		authorization: {
			permissions: { resourceSpecific: [{ name: ACTIVITY_PERMISSION, type: 'Application' }] }
		}
	};
}

// The zip a tenant admin uploads to the org catalog: the manifest and the two icons, at its root.
export function makeTeamsAppPackage(
	settings: TeamsAppPackageSettings,
	icons: TeamsAppIcons
): Uint8Array {
	const manifest = `${JSON.stringify(makeTeamsAppManifest(settings), null, 2)}\n`;
	return zipSync(
		{
			'manifest.json': strToU8(manifest),
			[ICON_FILES.color]: icons.color,
			[ICON_FILES.outline]: icons.outline
		},
		{ mtime: FILE_TIME }
	);
}

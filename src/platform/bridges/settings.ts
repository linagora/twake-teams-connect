import { allowlistSchema } from '../../config.js';
import type { Language } from '../../i18n/languages.js';
import { makeRedirectUri } from '../../modules/link/sign-in.js';
import type { PlatformConfig } from '../config.js';
import type { PreparingTenants } from '../connections/readiness.js';
import { makeSimulatorUrl, type BridgePorts } from './ports.js';
import { APPSERVICE_ID, BOT_LOCALPART, GHOST_LOCALPART_PREFIX } from './registrations.js';
import type { BridgeSecrets } from './secrets.js';
import { makeStatePrefix } from './sign-ins.js';

// What a bridge of the platform is, as its row keeps it.
export interface PlatformBridge {
	readonly id: string;
	readonly serverName: string;
	readonly homeserverUrl: string;
	readonly twakeChatUrl: string;
	readonly language: Language;
	readonly fileUrlsEnabled: boolean;
	readonly tenants: unknown;
	readonly allowlist: unknown;
}

// Where the platform serves a bridge, under its public or its internal address.
export function makeBridgeUrl(base: string, bridgeId: string): string {
	return `${base.replace(/\/+$/, '')}/bridges/${bridgeId}`;
}

// The bridge's ALLOWLIST: the stored allowlist as it is, with `preparing` added to the entry of each
// person who waits for a tenant. The stored allowlist, and every answer of the platform, keep their
// shape: only the bridge's process gets the key.
export function makeAllowlistSetting(allowlist: unknown, preparing: PreparingTenants): unknown {
	if (preparing.size === 0) return allowlist;
	return allowlistSchema.parse(allowlist).map((entry) => {
		const names = preparing.get(entry.matrixUserId);
		return names === undefined ? entry : { ...entry, preparing: names };
	});
}

// A bridge's settings: the platform's BRIDGE_ ones first, then its own, which they cannot change.
// Whether this start is the bridge's last is the platform's to say, as the one that deletes it (#318).
// Its allowlist carries, for each person, the tenants being prepared for them, which the platform
// computes at each start (#386).
export function makeBridgeSettings(
	config: PlatformConfig,
	bridge: PlatformBridge,
	secrets: BridgeSecrets,
	databaseUrl: string,
	ports: BridgePorts,
	beingRemoved: boolean,
	preparing: PreparingTenants
): Record<string, string> {
	return {
		...config.bridgeSettings,
		DATABASE_URL: databaseUrl,
		HOMESERVER_URL: bridge.homeserverUrl,
		HOMESERVER_NAME: bridge.serverName,
		TWAKE_CHAT_URL: bridge.twakeChatUrl,
		BRIDGE_LANGUAGE: bridge.language,
		// Only what turns them off: a platform whose own setting turns them off for every bridge keeps
		// them off for this one.
		...(bridge.fileUrlsEnabled ? {} : { FILE_URLS_ENABLED: 'false' }),
		// The homeserver of a bridge the platform runs is Twake Chat's: its server keeps each person's
		// language.
		PERSON_LANGUAGES_FROM_TWAKE_CHAT: 'true',
		APPSERVICE_ID,
		APPSERVICE_URL: makeBridgeUrl(config.internalUrl, bridge.id),
		APPSERVICE_AS_TOKEN: secrets.asToken,
		APPSERVICE_HS_TOKEN: secrets.hsToken,
		DOUBLE_PUPPET_AS_TOKEN: secrets.doublePuppetToken,
		BOT_LOCALPART,
		GHOST_LOCALPART_PREFIX,
		TOKEN_ENCRYPTION_KEY: secrets.tokenEncryptionKey,
		PUBLIC_URL: makeBridgeUrl(config.publicUrl, bridge.id),
		// One redirect URI for every bridge, the one the platform's app registration lists, whose
		// callback goes on to the bridge whose id starts the state.
		SIGN_IN_REDIRECT_URI: makeRedirectUri(config.publicUrl),
		SIGN_IN_STATE_PREFIX: makeStatePrefix(bridge.id),
		TENANTS: JSON.stringify(bridge.tenants),
		ALLOWLIST: JSON.stringify(makeAllowlistSetting(bridge.allowlist, preparing)),
		BEING_REMOVED: String(beingRemoved),
		HTTP_HOST: '127.0.0.1',
		HTTP_PORT: String(ports.http),
		METRICS_PORT: String(ports.metrics),
		// A bridge plays Teams with the simulator in the platform's tests alone, whose browser reaches
		// its pages on loopback.
		SIMULATOR_PORT: String(ports.simulator),
		SIMULATOR_PUBLIC_URL: makeSimulatorUrl(ports)
	};
}

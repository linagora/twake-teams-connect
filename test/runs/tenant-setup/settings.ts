import { isAbsolute } from 'node:path';
import { z } from 'zod';

import {
	httpUrl,
	isSecureOrLocal,
	listInvalidSettings,
	loadConfidentialClient,
	port,
	setting,
	type ConfidentialClient,
	type InvalidSetting
} from '../../../src/config.js';
import { AUTHORITY_URL, GRAPH_URL } from '../../../src/product/graph/client.js';

// The two LINAGORA apps of the run: the onboarding app, which does the tenant setup in a tenant
// admin's session, and the LINAGORA app that the bridges act through (docs/setup-m365.md).
export type AppName = 'onboarding' | 'bridge';

export const APP_NAMES: readonly AppName[] = ['onboarding', 'bridge'];

export interface RunApp {
	readonly name: AppName;
	readonly client: ConfidentialClient;
}

export interface RunSettings {
	readonly resultsFile: string;
	readonly callbackPort: number;
	readonly authorityUrl: string;
	readonly graphUrl: string;
	readonly apps: Readonly<Record<AppName, RunApp | null>>;
}

export type RunSettingsLoad =
	| { readonly ok: true; readonly value: RunSettings }
	| { readonly ok: false; readonly invalid: readonly InvalidSetting[] };

// The platform's names for the same settings: the bridges' app is a BRIDGE_ setting, and the
// onboarding app's, apart from it, an ONBOARDING_ one (.env.platform.example).
const APP_PREFIXES: Readonly<Record<AppName, string>> = {
	onboarding: 'ONBOARDING_',
	bridge: 'BRIDGE_'
};

// What the app's credential goes to must be Microsoft, or a fake of it on this machine.
const microsoftUrl = httpUrl
	.refine((url) => isSecureOrLocal(new URL(url)), 'Neither HTTPS nor a local address')
	.transform((url) => url.replace(/\/+$/, ''));

const settingsSchema = z.object({
	RUN_RESULTS_FILE: setting(z.string().refine(isAbsolute, 'Not an absolute path')),
	RUN_CALLBACK_PORT: setting(port.default(8765)),
	MICROSOFT_AUTHORITY_URL: setting(microsoftUrl.default(AUTHORITY_URL)),
	MICROSOFT_GRAPH_URL: setting(microsoftUrl.default(GRAPH_URL))
});

export function loadRunSettings(env: NodeJS.ProcessEnv): RunSettingsLoad {
	const parsed = settingsSchema.safeParse(env);
	const onboarding = loadApp(env, 'onboarding');
	const bridge = loadApp(env, 'bridge');
	const invalid = [
		...(parsed.success ? [] : listInvalidSettings(env, parsed.error)),
		...(onboarding.ok ? [] : onboarding.invalid),
		...(bridge.ok ? [] : bridge.invalid)
	];
	if (!parsed.success || !onboarding.ok || !bridge.ok) return { ok: false, invalid };
	if (onboarding.value === null && bridge.value === null) {
		return {
			ok: false,
			invalid: [{ key: 'ONBOARDING_MICROSOFT_CLIENT_ID', problem: 'Neither app is set' }]
		};
	}
	return {
		ok: true,
		value: {
			resultsFile: parsed.data.RUN_RESULTS_FILE,
			callbackPort: parsed.data.RUN_CALLBACK_PORT,
			authorityUrl: parsed.data.MICROSOFT_AUTHORITY_URL,
			graphUrl: parsed.data.MICROSOFT_GRAPH_URL,
			apps: { onboarding: onboarding.value, bridge: bridge.value }
		}
	};
}

type AppLoad =
	| { readonly ok: true; readonly value: RunApp | null }
	| { readonly ok: false; readonly invalid: readonly InvalidSetting[] };

// An app none of whose settings is set is left out, and a half-set one stops the run: the bridge's
// settings are read as the bridge reads them, a client id and a certificate with its private key,
// whose problems never quote what a setting holds.
function loadApp(env: NodeJS.ProcessEnv, name: AppName): AppLoad {
	const prefix = APP_PREFIXES[name];
	const own = {
		MICROSOFT_CLIENT_ID: env[`${prefix}MICROSOFT_CLIENT_ID`],
		MICROSOFT_CLIENT_CERTIFICATE: env[`${prefix}MICROSOFT_CLIENT_CERTIFICATE`],
		MICROSOFT_CLIENT_PRIVATE_KEY: env[`${prefix}MICROSOFT_CLIENT_PRIVATE_KEY`]
	};
	if (Object.values(own).every((value) => value === undefined || value === '')) {
		return { ok: true, value: null };
	}
	const loaded = loadConfidentialClient(own);
	if (loaded.ok) return { ok: true, value: { name, client: loaded.value } };
	return {
		ok: false,
		invalid: loaded.invalid.map(({ key, problem }) =>
			// The apps take a certificate and its private key, and no client secret.
			key === 'MICROSOFT_CLIENT_SECRET'
				? {
						key: `${prefix}MICROSOFT_CLIENT_CERTIFICATE`,
						problem: 'Missing, with its private key: the run takes a certificate, not a secret'
					}
				: { key: `${prefix}${key}`, problem }
		)
	};
}

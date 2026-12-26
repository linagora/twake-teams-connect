import { z } from 'zod';

import {
	emailDomain,
	jsonSetting,
	listInvalidSettings,
	loadConfidentialClient,
	port,
	setting,
	type ConfidentialClient,
	type InvalidSetting,
	type SettingsResult
} from '../../src/config.js';
import type { ConnectionRole } from '../../src/platform/schema.js';

// The settings of the tenant setup's contract suite against Graph, which docs/setup-m365.md lists. The
// onboarding app's credential is the platform's own setting, as the run of #381 takes it: its
// certificate and private key come from the shell, never from the file.
export interface GraphSetupSettings {
	readonly role: ConnectionRole;
	readonly onboardingClient: ConfidentialClient;
	// The app that the cases add to the tenant and delete from it.
	readonly bridgeAppId: string;
	readonly adminAddress: string;
	readonly memberAddress: string;
	readonly guestDomain: string;
	// Whether the run holds the cases that watch a page of Microsoft's.
	readonly pageCases: boolean;
	readonly callbackPort: number;
	readonly browserCommand: readonly string[] | undefined;
}

// The name of the test app that docs/setup-m365.md has the maintainer make.
export const TEST_APP_NAME = 'Twake Teams Connect contract test app';

const clientId = z.guid('Not a client id').transform((id) => id.toLowerCase());

const settingsSchema = z.object({
	CONTRACT_SETUP_ROLE: setting(z.enum(['home', 'partner'])),
	CONTRACT_SETUP_APP_ID: setting(clientId),
	CONTRACT_SETUP_ADMIN: setting(z.email()),
	CONTRACT_SETUP_MEMBER: setting(z.email()),
	CONTRACT_SETUP_GUEST_DOMAIN: setting(emailDomain.transform((domain) => domain.toLowerCase())),
	CONTRACT_SETUP_PAGE_CASES: setting(z.stringbool().default(true)),
	CONTRACT_CALLBACK_PORT: setting(port.default(8765)),
	CONTRACT_BROWSER_COMMAND: setting(jsonSetting(z.array(z.string().min(1)).min(1)).optional())
});

// The apps that the adapter's suite, the bridges and the run of #381 act through, whose enterprise
// applications the cases of this suite never add or delete: a running bridge's holds the links of real
// test accounts.
const PROTECTED_APP_SETTINGS = [
	'MICROSOFT_CLIENT_ID',
	'BRIDGE_MICROSOFT_CLIENT_ID',
	'ONBOARDING_MICROSOFT_CLIENT_ID'
] as const;

export function loadGraphSetupSettings(env: NodeJS.ProcessEnv): SettingsResult<GraphSetupSettings> {
	const parsed = settingsSchema.safeParse(env);
	const onboarding = loadOnboardingClient(env);
	const invalid = [
		...(parsed.success ? [] : listInvalidSettings(env, parsed.error)),
		...(onboarding.ok ? [] : onboarding.invalid)
	];
	if (!parsed.success || !onboarding.ok) return { ok: false, invalid };
	const values = parsed.data;
	const problems: InvalidSetting[] = [];
	const protectedBy = PROTECTED_APP_SETTINGS.find(
		(key) => env[key]?.toLowerCase() === values.CONTRACT_SETUP_APP_ID
	);
	if (protectedBy !== undefined) {
		problems.push({
			key: 'CONTRACT_SETUP_APP_ID',
			problem: `The app of ${protectedBy}: the cases delete its enterprise application, which a running bridge may use`
		});
	}
	if (values.CONTRACT_SETUP_ADMIN.toLowerCase() === values.CONTRACT_SETUP_MEMBER.toLowerCase()) {
		problems.push({
			key: 'CONTRACT_SETUP_MEMBER',
			problem: 'The admin’s address: the member holds no role'
		});
	}
	if (problems.length > 0) return { ok: false, invalid: problems };
	return {
		ok: true,
		value: {
			role: values.CONTRACT_SETUP_ROLE,
			onboardingClient: onboarding.value,
			bridgeAppId: values.CONTRACT_SETUP_APP_ID,
			adminAddress: values.CONTRACT_SETUP_ADMIN,
			memberAddress: values.CONTRACT_SETUP_MEMBER,
			guestDomain: values.CONTRACT_SETUP_GUEST_DOMAIN,
			pageCases: values.CONTRACT_SETUP_PAGE_CASES,
			callbackPort: values.CONTRACT_CALLBACK_PORT,
			browserCommand: values.CONTRACT_BROWSER_COMMAND
		}
	};
}

// The onboarding app's registration, read as the bridge reads its own: a client id, and a certificate
// with its private key, whose problems never quote what a setting holds. The settings carry the
// platform's names, and the run takes no client secret.
function loadOnboardingClient(env: NodeJS.ProcessEnv): SettingsResult<ConfidentialClient> {
	const loaded = loadConfidentialClient({
		MICROSOFT_CLIENT_ID: env['ONBOARDING_MICROSOFT_CLIENT_ID'],
		MICROSOFT_CLIENT_CERTIFICATE: env['ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE'],
		MICROSOFT_CLIENT_PRIVATE_KEY: env['ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY']
	});
	if (loaded.ok) return loaded;
	return {
		ok: false,
		invalid: loaded.invalid.map(({ key, problem }) =>
			key === 'MICROSOFT_CLIENT_SECRET'
				? {
						key: 'ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE',
						problem: 'Missing, with its private key: the run takes a certificate, not a secret'
					}
				: { key: `ONBOARDING_${key}`, problem }
		)
	};
}

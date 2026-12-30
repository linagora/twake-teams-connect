import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { renderNotice } from '../src/notices.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { makeToken } from './harness/bridge-process.js';
import { getKeyCanary } from './harness/certificates.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import {
	FIRST_MESSAGE_STARTS,
	LINK_CONFIRMATION_STARTS,
	READY_SIGN_IN_URLS_STARTS,
	TENANTS_BEING_PREPARED_STARTS
} from './harness/languages.js';
import {
	askBot,
	hideIssuedTokens,
	joinBotChat,
	readSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import {
	CHART_VERSION,
	hideRegistrationTokens,
	makePlatformBridge,
	type PlatformBridge
} from './harness/platform-bridge.js';
import {
	countReadinessRestarts,
	countSessionDecisions,
	runTenantSession,
	waitForSessionDecisions
} from './harness/platform-sessions.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import type { InternalUser } from './harness/stack.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import {
	makeTestTeams,
	toAllowlistSetting,
	toTenantSetting,
	type AllowlistedUser
} from './harness/teams.js';

// The case that the development platform showed (#386): a person who has a link at the home tenant,
// whose entry then names a tenant that a session set up, where no account of theirs is assigned. The
// whole chain runs: the platform's allowlist and sessions, against a fake Microsoft, and a bridge it
// runs against a Synapse.

const ORGANIZATION = 'org-readiness-linked';

// The tenant that sessions set up, a partner's, whose admin signs in as the account below.
const ONYX = {
	id: randomUUID(),
	name: 'Onyx Partners',
	domain: 'onyx-partners.test',
	admin: 'admin@onyx-partners.test'
};

const teams = makeTestTeams(['dana']);
const [dana] = teams.allowlist as [AllowlistedUser];

describe('the bridge bot when the entry of a person who has a link names a tenant that a session set up', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridge: PlatformBridge;

	// The allowlist with the person's entry naming these tenants.
	const putEntryNaming = (tenants: readonly string[]) =>
		platform.callApi('PUT', `/bridges/${bridge.id}/allowlist`, [
			{ ...toAllowlistSetting(dana), tenants }
		]);
	// The tenants whose sign-in URL the bot gave the person, in the order of its messages. A line of
	// its answer to status that ends in one word reads like a URL's line, so that only the messages
	// that hold a sign-in URL are read.
	const listTenantsOffered = async (user: InternalUser, roomId: string): Promise<string[]> => {
		const messages = await user.matrix.fetchMessages(roomId, bridge.botUserId);
		return messages
			.filter(({ body }) => (body ?? '').includes('/signin/'))
			.flatMap(({ body }) => [...readSignInUrls(bridge, body).keys()]);
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		microsoft = await startFakeMicrosoft({ onboardingApp: true });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings,
			// The simulator keeps the person's account and tokens across the restarts that the changes
			// and the sessions make, as Microsoft would keep them.
			bridgeSettings: {
				BRIDGE_SIMULATOR_STATE_FILE: join(tmpdir(), `simulator-${makeToken().slice(0, 8)}.json`)
			}
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		if (microsoft.onboardingApp !== null) {
			platform.logGuard.addCanary(getKeyCanary(microsoft.onboardingApp.privateKeyPem));
		}
		platform.logGuard.addCanary(dana.email);
		platform.logGuard.addCanary(ONYX.admin);
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		await microsoft.control.addTenant(ONYX.id, ONYX.name, [ONYX.domain]);
		await microsoft.control.addUser(ONYX.id, ONYX.admin, 'Member', [], null, true);
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: teams.twakeChatUrl,
			tenants: { home: toTenantSetting(teams.home) }
		});
		if (created.status !== 201) throw new Error(`The creation answered ${String(created.status)}`);
		bridge = makePlatformBridge(platform, synapse, (created.body as { id: string }).id);
		hideRegistrationTokens(platform, workplace, bridge.id);
		await signAgreement(platform, bridge.id);
	}, 300_000);

	afterEach(async () => {
		await hideIssuedTokens(bridge);
		expect(platform.findLogViolations()).toEqual([]);
		// Each restart, the readiness one included, stopped the bridge's process as a SIGTERM asks.
		expect(
			platform
				.findBridgeEnds(bridge.id)
				.filter(({ exitCode, signal }) => exitCode !== 0 || signal !== null)
		).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it('tells them that the access is being prepared and gives no URL for it, until the session of the update URL made the account ready, which gives it once', async () => {
		const user = await bridge.registerInternalUser(dana);
		await bridge.simulator.addUser(teams.home.id, dana.email, 'Member');
		expect((await putEntryNaming([teams.home.name])).status).toBe(200);
		const roomId = await joinBotChat(bridge, user);
		const first = await waitForBotMessage(bridge, user, roomId, FIRST_MESSAGE_STARTS.fr);
		await signIn(bridge, readSignInUrls(bridge, first.body).get(teams.home.name) ?? '', dana.email);
		await waitForBotMessage(bridge, user, roomId, LINK_CONFIRMATION_STARTS.fr);
		// The tenant is connected, and set up by the session, while no entry names it.
		const decisions = countSessionDecisions(platform);
		await runTenantSession(platform, microsoft, bridge.id, ONYX.admin, { role: 'partner' });
		await waitForSessionDecisions(platform, decisions + 1);

		expect((await putEntryNaming([teams.home.name, ONYX.name])).status).toBe(200);

		const told = await waitForBotMessage(bridge, user, roomId, TENANTS_BEING_PREPARED_STARTS.fr);
		expect(told.body).toBe(
			renderNotice({ kind: 'tenantsBeingPrepared', tenants: [ONYX.name] }, 'fr')
		);
		expect(await listTenantsOffered(user, roomId)).toEqual([teams.home.name]);
		expect(await askBot(bridge, user, roomId, 'link')).toBe(
			renderNotice({ kind: 'signInUrls', urls: [], preparing: [ONYX.name] }, 'fr')
		);
		const status = await askBot(bridge, user, roomId, 'status');
		expect(status).toContain(`• ${teams.home.name} : active`);
		expect(status).toContain(
			`• ${ONYX.name} : aucune pour l’instant, votre accès est en cours de préparation`
		);

		await runTenantSession(platform, microsoft, bridge.id, ONYX.admin, { tenantId: ONYX.id });

		const ready = await waitForBotMessage(bridge, user, roomId, READY_SIGN_IN_URLS_STARTS.fr);
		expect([...readSignInUrls(bridge, ready.body).keys()]).toEqual([ONYX.name]);
		expect(await listTenantsOffered(user, roomId)).toEqual([teams.home.name, ONYX.name]);
		// The bot may write before the platform sees the bridge ready and logs the restart.
		await waitForSessionDecisions(platform, decisions + 2);
		expect(countReadinessRestarts(platform)).toBe(1);
		expect(await askBot(bridge, user, roomId, 'status')).not.toContain('préparation');
	}, 600_000);
});

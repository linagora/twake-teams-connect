import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import {
	hideIssuedTokens,
	LINK_BROKEN_NOTICE,
	linkAccount,
	waitForBotMessage
} from './harness/linking.js';
import {
	CHART_VERSION,
	linkGuest,
	startPlatformOrganization,
	type PlatformOrganization
} from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { startOrganizationSynapse, type OrganizationSynapse } from './harness/synapse.js';
import { waitForValue } from './harness/wait.js';

const ORGANIZATION = 'org-billed';

// A bridge's statement of a month, as the admin API gives it.
interface BridgeStatement {
	readonly month: string;
	readonly bridgeId: string;
	readonly organizationId: string;
	readonly billedInternalUsers: number;
	readonly matrixUserIds: readonly string[];
}

// The month of the instant, in UTC, as YYYY-MM.
function formatMonth(date: Date): string {
	return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

describe("the platform's statements of billed internal users", () => {
	const now = new Date();
	const thisMonth = formatMonth(now);
	const nextMonth = formatMonth(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let organization: PlatformOrganization;

	const fetchStatement = async (month: string): Promise<BridgeStatement> => {
		const answer = await platform.callApi(
			'GET',
			`/bridges/${organization.bridge.id}/statements/${month}`
		);
		expect(answer.status).toBe(200);
		return answer.body as BridgeStatement;
	};
	// The month's statement once the platform copied the bridge's periods as they now are.
	const waitForStatement = (month: string, billedInternalUsers: number) =>
		waitForValue(async () => {
			const statement = await fetchStatement(month);
			return statement.billedInternalUsers === billedInternalUsers ? statement : null;
		}, `the statement of ${month} to count ${billedInternalUsers}`);

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		workplace.writeSecret(`twake-chat-values-${ORGANIZATION}`, { 'values.yaml': 'synapse: {}\n' });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { PLATFORM_LINK_PERIODS_COPY_SECONDS: '1' }
		});
		organization = await startPlatformOrganization(
			platform,
			workplace,
			ORGANIZATION,
			synapse,
			'ana'
		);
	}, 300_000);

	afterEach(async () => {
		await hideIssuedTokens(organization.bridge);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it('counts once in the month an internal user with two links, one of them broken, and in the next months while a link runs', async () => {
		const { bridge, teams, entry } = organization;
		const guest = await linkGuest(platform, bridge, entry, teams.partner);
		await bridge.simulator.addUser(teams.home.id, entry.email, 'Guest');
		await linkAccount(bridge, guest.user, teams.home.name);
		// The partner link breaks once the bridge needs its refused refresh token, for a message.
		const colleagueId = await bridge.simulator.addUser(
			teams.home.id,
			`colleague@${teams.home.emailDomain}`,
			'Member',
			[],
			'Colleague'
		);
		await bridge.simulator.revokeRefreshTokens(guest.teamsUserId);
		const chat = await bridge.simulator.createChat('oneOnOne', [colleagueId, guest.teamsUserId]);
		await bridge.simulator.postMessage(chat.id, colleagueId, '<p>meanwhile</p>');
		await waitForBotMessage(bridge, guest.user, guest.roomId, LINK_BROKEN_NOTICE);

		const statement = await waitForStatement(thisMonth, 1);

		const expected = {
			month: thisMonth,
			bridgeId: bridge.id,
			organizationId: ORGANIZATION,
			billedInternalUsers: 1,
			matrixUserIds: [entry.matrixUserId]
		};
		expect(statement).toEqual(expected);
		expect(await fetchStatement(nextMonth)).toEqual({ ...expected, month: nextMonth });
		const { month: _month, ...bridgeStatement } = expected;
		expect((await platform.callApi('GET', `/statements/${thisMonth}`)).body).toEqual({
			month: thisMonth,
			bridges: [bridgeStatement]
		});
		expect(JSON.parse(await platform.runCli(['statements', 'show', thisMonth]))).toEqual({
			month: thisMonth,
			bridges: [bridgeStatement]
		});
		expect(
			JSON.parse(await platform.runCli(['bridges', 'statement', bridge.id, thisMonth]))
		).toEqual(expected);
	}, 300_000);

	it('keeps counting an internal user in the month the allowlist ended their links, and no longer in the next', async () => {
		const { bridge, entry } = organization;

		const changed = await platform.callApi('PUT', `/bridges/${bridge.id}/allowlist`, []);

		expect(changed.status).toBe(200);
		expect((await waitForStatement(nextMonth, 0)).matrixUserIds).toEqual([]);
		expect(await fetchStatement(thisMonth)).toMatchObject({
			billedInternalUsers: 1,
			matrixUserIds: [entry.matrixUserId]
		});
	}, 120_000);

	it('refuses a month it cannot read, and a bridge it does not know', async () => {
		for (const month of ['2026-13', '2026-1', '0099-01', 'december']) {
			expect(await platform.callApi('GET', `/statements/${month}`)).toEqual({
				status: 400,
				body: { error: 'invalid', issues: [{ path: 'month', message: 'Not a month, as YYYY-MM' }] }
			});
		}
		expect(
			(await platform.callApi('GET', `/bridges/0123456789ab/statements/${thisMonth}`)).status
		).toBe(404);
	});
});

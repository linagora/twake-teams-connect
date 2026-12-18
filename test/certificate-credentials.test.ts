import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
	CREDENTIALS_REJECTED_TYPE,
	findSecretsInReports,
	waitForRejection
} from './harness/alerts.js';
import { getKeyCanary, makeTestCertificate } from './harness/certificates.js';
import { hideIssuedTokens, requestSignInUrls, signIn } from './harness/linking.js';
import { joinPortalRoom, startChat, waitForContents } from './harness/portal-rooms.js';
import { fetchLinkId } from './harness/postgres.js';
import { getSentry, useStack } from './harness/stack.js';
import {
	linkPartnerGuest,
	waitForSubscription,
	waitForSubscriptionState
} from './harness/subscriptions.js';

const CERTIFICATE = makeTestCertificate();
// A certificate of another key, as the tenant admin's after they replaced the bridge's.
const OTHER_CERTIFICATE = makeTestCertificate();

describe('a bridge that authenticates with a certificate', () => {
	const stack = useStack({
		internalUsers: ['ana', 'ben', 'cleo'],
		sentry: true,
		env: {
			MICROSOFT_CLIENT_SECRET: '',
			MICROSOFT_CLIENT_CERTIFICATE: CERTIFICATE.certificatePem,
			MICROSOFT_CLIENT_PRIVATE_KEY: CERTIFICATE.privateKeyPem,
			SUBSCRIPTION_RENEWAL_SECONDS: '2'
		}
	});
	beforeEach(() => {
		stack().logGuard.addCanary(getKeyCanary(CERTIFICATE.privateKeyPem));
	});
	afterEach(async () => {
		await stack().simulator.setClientCertificate(CERTIFICATE.certificatePem);
		await hideIssuedTokens(stack());
	});

	it('links an internal user, refreshes their access and renews their subscription, with an assertion Microsoft checks against its certificate', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'ana');
		const subscription = await waitForSubscription(stack(), teamsUserId);

		const renewed = await waitForSubscriptionState(
			stack(),
			subscription.id,
			({ renewals }) => renewals >= 1,
			'a renewal of the subscription'
		);
		const metrics = await (await fetch(`${stack().bridge.metricsUrl}/metrics`)).text();

		expect(renewed.accessTokenCount).toBe(renewed.renewals + 1);
		expect(stack().logGuard.findViolations({ stdout: [], stderr: metrics.split('\n') })).toEqual(
			[]
		);
	});

	it('raises the alert when a refresh meets a certificate Microsoft no longer knows, which breaks no link', async () => {
		const started = await startChat(stack(), 'ben', 'Dina');
		await stack().simulator.postMessage(started.chat.id, started.teamsUser.id, '<p>before</p>');
		await waitForContents(started.guest, await joinPortalRoom(started.guest), 1);
		const linkId = await fetchLinkId(stack().databaseUrl, started.guest.teamsUserId);

		await stack().simulator.setClientCertificate(OTHER_CERTIFICATE.certificatePem);
		await stack().simulator.postMessage(started.chat.id, started.teamsUser.id, '<p>meanwhile</p>');
		const report = await waitForRejection(getSentry(stack()), (tags) => tags['linkId'] === linkId);

		expect(report.type).toBe(CREDENTIALS_REJECTED_TYPE);
		expect(await fetchLinkId(stack().databaseUrl, started.guest.teamsUserId)).toBe(linkId);
		expect(await findSecretsInReports(stack())).toEqual([]);
	});

	it('raises the alert when a sign-in meets a certificate Microsoft no longer knows, whose page asks to come back later', async () => {
		const cleo = await stack().registerInternalUser('cleo');
		const { home } = stack().teams;
		await stack().simulator.addUser(home.id, cleo.entry.email, 'Member');
		const { urls } = await requestSignInUrls(stack(), cleo);
		await stack().simulator.setClientCertificate(OTHER_CERTIFICATE.certificatePem);
		const page = await signIn(stack(), urls.get(home.name) ?? '', cleo.entry.email);
		const report = await waitForRejection(
			getSentry(stack()),
			(tags) => tags['tenantId'] === home.id && tags['linkId'] === undefined
		);

		expect(report.type).toBe(CREDENTIALS_REJECTED_TYPE);
		expect(page.status).toBe(500);
		expect(page.html).toMatch(/Rouvrez l’adresse de connexion dans quelques minutes/);
		expect(await findSecretsInReports(stack())).toEqual([]);
	});
});

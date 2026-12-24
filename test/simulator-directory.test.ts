import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { SIGN_IN_SCOPES } from '../src/product/port.js';
import { GRAPH_APP_ID, SimulatedDirectory } from '../src/product/simulator/directory.js';
import { SimulatedMicrosoft } from '../src/product/simulator/microsoft.js';

// What no black box of the platform reaches in the simulator's Microsoft: what a tenant keeps when
// an enterprise application goes, a grant that Graph refuses to make twice, and the tenants whose
// admin has to consent before the bridge's sign-in lets an account in.

const APP_ID = randomUUID();

function makeDirectoryWithApp(): {
	readonly directory: SimulatedDirectory;
	readonly tenantId: string;
	readonly clientId: string;
	readonly resourceId: string;
} {
	const directory = new SimulatedDirectory();
	directory.registerApp(APP_ID, 'The app');
	const tenantId = randomUUID();
	const added = directory.addApplication(tenantId, APP_ID);
	const graph = directory.findApplicationByAppId(tenantId, GRAPH_APP_ID);
	if (typeof added === 'string' || graph === null) throw new Error('The directory holds no app');
	return { directory, tenantId, clientId: added.id, resourceId: graph.id };
}

describe("a tenant's directory in the simulator", () => {
	it('takes the grants of an enterprise application with it when the application is deleted', () => {
		const { directory, tenantId, clientId, resourceId } = makeDirectoryWithApp();
		directory.addGrant(tenantId, {
			clientId,
			consentType: 'AllPrincipals',
			principalId: null,
			resourceId,
			scope: 'User.Read'
		});

		const removed = directory.removeApplication(tenantId, clientId);

		expect(removed).toBe(true);
		expect(directory.listGrants(tenantId)).toEqual([]);
	});

	it('refuses a second grant of a client to a resource for the same consent type and principal', () => {
		const { directory, tenantId, clientId, resourceId } = makeDirectoryWithApp();
		const grant = {
			clientId,
			consentType: 'AllPrincipals',
			principalId: null,
			resourceId,
			scope: 'User.Read'
		} as const;

		const first = directory.addGrant(tenantId, grant);
		const second = directory.addGrant(tenantId, grant);

		expect(typeof first).toBe('object');
		expect(second).toBe('exists');
	});
});

describe("the bridge's sign-in in the simulator", () => {
	const clientId = randomUUID();
	const redirectUri = 'http://bridge.test/signin/callback';
	const configured = { id: randomUUID(), name: 'Configured' };
	const added = { id: randomUUID(), name: 'Added' };
	const makeRequest = (): URLSearchParams =>
		new URLSearchParams({
			client_id: clientId,
			redirect_uri: redirectUri,
			response_type: 'code',
			code_challenge_method: 'S256',
			code_challenge: 'challenge',
			state: 'state',
			scope: SIGN_IN_SCOPES.join(' ')
		});

	it('lets an account of a configured tenant in with no consent, and waits for the consent of a tenant added later', () => {
		const microsoft = new SimulatedMicrosoft(
			{
				clientId,
				credential: { secret: 'secret' },
				redirectUri,
				authorityUrl: 'http://microsoft.test'
			},
			[configured]
		);
		microsoft.addTenant(added);
		microsoft.addUser(configured.id, {
			email: 'one@configured.test',
			type: 'Member',
			displayName: 'One',
			lacks: []
		});
		microsoft.addUser(added.id, {
			email: 'two@added.test',
			type: 'Member',
			displayName: 'Two',
			lacks: []
		});

		const inConfigured = microsoft.signIn(configured.id, makeRequest(), 'one@configured.test');
		const beforeConsent = microsoft.signIn(added.id, makeRequest(), 'two@added.test');
		const application = microsoft.directory.addApplication(added.id, clientId);
		const graph = microsoft.directory.findApplicationByAppId(added.id, GRAPH_APP_ID);
		if (typeof application === 'string' || graph === null) throw new Error('No app to grant');
		microsoft.directory.addGrant(added.id, {
			clientId: application.id,
			consentType: 'AllPrincipals',
			principalId: null,
			resourceId: graph.id,
			scope: SIGN_IN_SCOPES.join(' ')
		});
		const afterGrant = microsoft.signIn(added.id, makeRequest(), 'two@added.test');

		expect(inConfigured.ok).toBe(true);
		expect(beforeConsent).toEqual({ ok: false, problem: 'needs admin approval' });
		expect(afterGrant.ok).toBe(true);
		expect(microsoft.hasConsented(added.id)).toBe(true);
	});
});

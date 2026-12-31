import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import { CHART_VERSION, makePlatformBridge } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-checked';
// What a deletion that the control plane stops tells the platform admin to do, after the reason.
const WHAT_TO_DO =
	'Unsuspend the organization or have its deployment repaired, then ask for the deletion again.';

interface AnsweredBridge {
	readonly id: string;
	readonly state: string;
	readonly running: boolean;
}

// The control plane deploys a forced update, checks the organization's releases, and rolls the
// chart back when the check fails, which drops the registrations the update mounted (#278).
describe("the platform and the control plane's check of its updates", () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId: string | null = null;

	const askToCreate = () =>
		platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: 'https://chat.example.org',
			tenants: {
				home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
				partners: []
			}
		});

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it("fails the registrations of a creation whose update the control plane rolls back at its check, naming the control plane's state, and completes it once the deployment recovered", async () => {
		workplace.failNextCheck();

		const failed = await askToCreate();

		expect(failed.status).toBe(502);
		expect(failed.body).toMatchObject({
			error: 'failed',
			step: 'registrations',
			reason:
				'The control plane failed the update: its deployment of the organization is failed at verify-upgrade',
			bridge: { state: 'creating', failedStep: 'registrations', running: false }
		});
		workplace.recoverDeployment(ORGANIZATION);
		const resumed = await askToCreate();
		expect(resumed.status).toBe(201);
		const bridge = resumed.body as AnsweredBridge;
		expect(bridge).toMatchObject({ state: 'running', running: true });
		bridgeId = bridge.id;
		const platformBridge = makePlatformBridge(platform, synapse, bridge.id);
		const alice = await TestMatrixUser.register(synapse.url, 'alice');
		const roomId = await platformBridge.openDirectChat(alice);
		await alice.sendText(roomId, 'help');
		expect((await platformBridge.waitForAnswer(alice, roomId)).body).toMatch(/^Commandes/);
	}, 300_000);

	it('takes a bridge off an organization whose deployment failed without an update, and keeps its registrations until an update passed', async () => {
		if (bridgeId === null) throw new Error('No bridge was created');
		const readValues = () => workplace.readSecret(`twake-chat-values-${ORGANIZATION}`);
		const registrations = [
			`twake-teams-connect-${bridgeId}`,
			`twake-teams-connect-${bridgeId}-double-puppet`
		];
		workplace.failNextCheck();
		const failed = await platform.callApi('DELETE', `/bridges/${bridgeId}`);
		const updates = workplace.updates.length;

		const stopped = await platform.callApi('DELETE', `/bridges/${bridgeId}`);

		expect(failed).toMatchObject({
			status: 502,
			body: {
				step: 'registrations',
				reason: `The control plane failed the update: its deployment of the organization is failed at verify-upgrade. ${WHAT_TO_DO}`
			}
		});
		expect(stopped).toMatchObject({
			status: 502,
			body: {
				step: 'registrations',
				reason: `The control plane holds the deployment stopped: its deployment of the organization is failed at verify-upgrade. ${WHAT_TO_DO}`,
				bridge: { state: 'deleting' }
			}
		});
		expect(workplace.updates).toHaveLength(updates);
		expect(readValues()?.['values.yaml']).not.toContain(bridgeId);
		expect(workplace.listSecretNames()).toEqual(expect.arrayContaining(registrations));
		workplace.recoverDeployment(ORGANIZATION);
	}, 300_000);

	it('forces no update while the control plane runs another operation, asks again a change it refuses with 409, and completes a deletion once its update is taken and checked and the registrations are deleted', async () => {
		if (bridgeId === null) throw new Error('No bridge was created');
		const updatesBefore = workplace.updates.length;
		const readsBefore = workplace.busyStatusReads;
		const endOtherOperation = workplace.holdAnotherOperation(ORGANIZATION);
		workplace.answerNextUpdateBusy();
		workplace.answerNextDeletionBusy();

		const deletion = platform.callApi('DELETE', `/bridges/${bridgeId}`);
		await waitUntil(
			async () => Promise.resolve(workplace.busyStatusReads > readsBefore),
			"the platform's read of the other operation"
		);
		expect(workplace.updates).toHaveLength(updatesBefore);
		endOtherOperation();
		const deleted = await deletion;

		expect(deleted.status).toBe(200);
		expect(deleted.body).toMatchObject({ state: 'deleted' });
		// The update's, then the deletion's of the registrations.
		expect(workplace.busyAnswers).toBe(2);
		expect(workplace.updates).toHaveLength(updatesBefore + 1);
		expect(workplace.listSecretNames()).toEqual([`twake-chat-values-${ORGANIZATION}`]);
	}, 300_000);
});

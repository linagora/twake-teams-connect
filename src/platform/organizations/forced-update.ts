import { setTimeout as sleep } from 'node:timers/promises';

import type { ControlPlaneApi, DeploymentStatus } from './control-plane.js';

// How often the platform reads the control plane's status while another operation or its own
// update runs: a status read costs the control plane one row, where a refused update costs it an
// audit entry and an error.
const STATUS_POLL_MS = 2_000;

// The states an organization's deployment leaves only by an act of the deployment team, which the
// platform does not wait for: a failed operation, and a deletion (twake-chat-control-plane 5.3.24,
// its deployments' pipeline, read 2026-12-19).
const STOPPED_STATES = new Set(['failed', 'deleting', 'deleted']);

// The control plane did not end the organization's update the platform forced as it should: it
// failed or rolled it back, held its deployment in another operation the whole time, or did not
// end it in time. Its message names the control plane's state and step, which the step's failure
// shows.
export class ForcedUpdateError extends Error {
	override readonly name = 'ForcedUpdateError';
	constructor(outcome: string, status: DeploymentStatus) {
		super(
			`The control plane ${outcome}: its deployment of the organization is ${status.status} at ${
				status.currentStep ?? 'no step'
			}`
		);
	}
}

// Forces the organization's update and follows it to its end (#278). The control plane takes an
// update only while its deployment of the organization succeeded, deploys the chart, checks the
// organization's releases, and rolls the chart back when the check fails. The platform forces the
// update once a read shows the deployment succeeded, a read that then stands for the deployment
// before the update: the update ended once the status succeeded with another deployedAt, or
// failed. A status read that fails is read again until the time runs out. An update the control
// plane took and then skipped looks like one it has not started, until the time runs out.
export async function forceUpdateToItsEnd(
	controlPlane: ControlPlaneApi,
	organizationId: string,
	chartVersion: string,
	timeoutMs: number
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	const fetchUntilDeadline = async (): Promise<DeploymentStatus> => {
		for (;;) {
			try {
				return await controlPlane.fetchDeploymentStatus(organizationId);
			} catch (error: unknown) {
				if (Date.now() >= deadline) throw error;
				await sleep(STATUS_POLL_MS);
			}
		}
	};
	let before = await fetchUntilDeadline();
	for (;;) {
		if (STOPPED_STATES.has(before.status)) {
			throw new ForcedUpdateError('holds the deployment stopped', before);
		}
		// A 409 means another operation began after the read.
		const taken =
			before.status === 'succeeded' &&
			(await controlPlane.forceUpdate(organizationId, chartVersion)) === 'accepted';
		if (taken) break;
		if (Date.now() >= deadline) {
			throw new ForcedUpdateError('ran another operation until the time ran out', before);
		}
		await sleep(STATUS_POLL_MS);
		before = await fetchUntilDeadline();
	}
	for (;;) {
		await sleep(STATUS_POLL_MS);
		const now = await fetchUntilDeadline();
		if (now.status === 'failed') throw new ForcedUpdateError('failed the update', now);
		if (now.status === 'succeeded' && now.deployedAt !== before.deployedAt) return;
		if (Date.now() >= deadline) {
			throw new ForcedUpdateError('did not end the update in time', now);
		}
	}
}

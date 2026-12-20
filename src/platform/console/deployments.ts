import type { Logger } from '../../infra/logger.js';
import type { ControlPlaneApi, Deployment } from '../organizations/control-plane.js';
import { summarizeError } from '../../infra/errors.js';

// The organizations the chat control plane deploys, or null when it does not answer, which a route
// tells its caller as the control plane's, and not as its own failure. The failure is logged by its
// kind and its codes.
export async function readDeployments(
	controlPlane: ControlPlaneApi,
	logger: Logger
): Promise<readonly Deployment[] | null> {
	try {
		return await controlPlane.listDeployments();
	} catch (error: unknown) {
		logger.warn(
			{ error: summarizeError(error) },
			'console could not read the control plane deployments'
		);
		return null;
	}
}

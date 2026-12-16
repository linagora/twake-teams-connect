import { reportError } from '../infra/errors.js';
import type { Logger } from '../infra/logger.js';
import type { TeamsAppAdapter } from './product/port.js';

// Microsoft rejected the Teams app's own credentials, which every activity notification needs. Its
// report keeps the type and drops the message, as every report does: the type names it.
export class TeamsAppCredentialsRejectedError extends Error {
	override readonly name = 'TeamsAppCredentialsRejectedError';
}

// Readiness's check of the Teams app's side: whether Microsoft gives the Teams app an app-only
// token. A rejection of the app's credentials raises an alert, since only the bridge admin mends
// them; once, until a check passes, since readiness asks every few seconds and a failure that
// passes between two rejections mends nothing.
export function makeTeamsAppHealthCheck(
	adapter: TeamsAppAdapter,
	logger: Logger
): () => Promise<boolean> {
	let hasAlerted = false;
	return async () => {
		const health = await adapter.checkHealth();
		if (health.ok) {
			hasAlerted = false;
		} else if (health.failure === 'CREDENTIALS_REJECTED' && !hasAlerted) {
			hasAlerted = true;
			reportError(
				logger,
				new TeamsAppCredentialsRejectedError(),
				{},
				'teams app credentials rejected'
			);
		}
		return health.ok;
	};
}

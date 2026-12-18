import type { ErrorReport, FakeSentry } from './fake-sentry.js';
import { hideIssuedTokens } from './linking.js';
import { getSentry, type Stack } from './stack.js';
import { waitForValue } from './wait.js';

// The report of Microsoft's rejection of the bridge's own credentials.
export const CREDENTIALS_REJECTED_TYPE = 'BridgeCredentialsRejectedError';

// The report of the rejection whose ids match: other links' refreshes may meet it meanwhile.
export function waitForRejection(
	sentry: FakeSentry,
	matches: (tags: ErrorReport['tags']) => boolean
): Promise<ErrorReport> {
	return waitForValue(
		async () =>
			sentry
				.listErrorReports()
				.find((report) => report.type === CREDENTIALS_REJECTED_TYPE && matches(report.tags)) ??
			null,
		'the alert'
	);
}

// The secrets the lines Sentry got hold, once the tokens the simulator issued so far joined the
// canaries.
export async function findSecretsInReports(running: Stack): Promise<string[]> {
	await hideIssuedTokens(running);
	const lines = getSentry(running).envelopes.flatMap((envelope) => envelope.split('\n'));
	return running.logGuard.findViolations({ stdout: [], stderr: lines });
}

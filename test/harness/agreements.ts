import type { RunningPlatform } from './platform.js';

// The agreement of a bridge's organization, signed on paper and recorded by LINAGORA, without which the
// platform gives no connection URL.
export async function signAgreement(
	platform: Pick<RunningPlatform, 'callApi'>,
	bridgeId: string
): Promise<void> {
	const signed = await platform.callApi('POST', `/bridges/${bridgeId}/agreement`, {
		signatory: 'Olivia Martin',
		position: 'Chief Information Officer',
		signedOn: '2026-12-01'
	});
	if (signed.status !== 201) throw new Error(`The agreement answered ${String(signed.status)}`);
}

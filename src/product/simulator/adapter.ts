import type { MicrosoftClient } from '../../config.js';
import { makeAuthorizeUrlAt, type TeamsAdapter } from '../port.js';
import type { SimulatedMicrosoft } from './microsoft.js';

export interface SimulatorAdapterOptions {
	readonly microsoft: SimulatedMicrosoft;
	// Where browsers reach the simulator's sign-in pages.
	readonly publicUrl: string;
	readonly client: MicrosoftClient;
}

// The TeamsAdapter on the simulator: it calls the simulated Microsoft as the Graph adapter calls
// Microsoft, as a confidential client.
export function makeSimulatorAdapter(options: SimulatorAdapterOptions): TeamsAdapter {
	const { microsoft, client } = options;
	return {
		makeAuthorizeUrl: (request) => makeAuthorizeUrlAt(options.publicUrl, client.clientId, request),
		connect: async (signIn) => {
			const redeemed = microsoft.redeemCode({
				...client,
				code: signIn.code,
				codeVerifier: signIn.codeVerifier,
				redirectUri: signIn.redirectUri
			});
			if (!redeemed.ok) return { ok: false, failure: 'REFUSED' };
			const account = microsoft.findAccount(redeemed.accessToken);
			if (account === null) return { ok: false, failure: 'REFUSED' };
			return {
				ok: true,
				value: {
					account: {
						id: account.id,
						tenantId: account.tenantId,
						type: account.type,
						email: account.email
					},
					refreshToken: redeemed.refreshToken
				}
			};
		},
		// The simulator offers none of the operations a link may lack.
		listCapabilities: async () => ({ ok: true, value: [] }),
		isHealthy: async () => microsoft.isHealthy
	};
}

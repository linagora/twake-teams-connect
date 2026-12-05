import { z } from 'zod';

// The simulator's control surface, as tests play Microsoft: tenants' accounts, health, and the
// tokens it issued.

export type TeamsUserType = 'Member' | 'Guest';

const issuedTokens = z.object({ tokens: z.array(z.string()) });

export class SimulatorControl {
	readonly #url: string;

	constructor(url: string) {
		this.#url = url;
	}

	async addUser(tenantId: string, email: string, type: TeamsUserType): Promise<void> {
		await this.#send('POST', `/_control/tenants/${encodeURIComponent(tenantId)}/users`, {
			email,
			type
		});
	}

	async setHealthy(healthy: boolean): Promise<void> {
		await this.#send('PUT', '/_control/health', { healthy });
	}

	async listIssuedTokens(): Promise<string[]> {
		const response = await fetch(`${this.#url}/_control/tokens`);
		return issuedTokens.parse(await response.json()).tokens;
	}

	async #send(method: string, path: string, body: object): Promise<void> {
		const response = await fetch(`${this.#url}${path}`, {
			method,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
	}
}

import { z } from 'zod';

// The simulator's control surface, as tests play Microsoft: tenants' accounts, health, the tokens
// it issued, and Graph's subscriptions with their notifications and lifecycle events.

export type TeamsUserType = 'Member' | 'Guest';

export type LifecycleEvent = 'reauthorizationRequired' | 'subscriptionRemoved';

const issuedTokens = z.object({ tokens: z.array(z.string()) });
const addedUser = z.object({ id: z.string() });

const subscription = z.object({
	id: z.string(),
	tenantId: z.string(),
	userId: z.string(),
	resource: z.string(),
	changeType: z.string(),
	includeResourceData: z.boolean(),
	notificationUrl: z.string(),
	lifecycleNotificationUrl: z.string(),
	clientState: z.string(),
	expirationDateTime: z.string(),
	renewals: z.number(),
	validations: z.number(),
	accessTokenCount: z.number()
});
const subscriptions = z.object({ subscriptions: z.array(subscription) });

export type SimulatedSubscription = z.infer<typeof subscription>;

const delivery = z.object({ status: z.number().nullable(), durationMs: z.number() });

export type Delivery = z.infer<typeof delivery>;

export class SimulatorControl {
	readonly #url: string;

	constructor(url: string) {
		this.#url = url;
	}

	// Adds an account and returns its Teams user id.
	async addUser(
		tenantId: string,
		email: string,
		type: TeamsUserType,
		lacks: readonly string[] = []
	): Promise<string> {
		const response = await this.#send(
			'POST',
			`/_control/tenants/${encodeURIComponent(tenantId)}/users`,
			{ email, type, lacks }
		);
		return addedUser.parse(await response.json()).id;
	}

	async setHealthy(healthy: boolean): Promise<void> {
		await this.#send('PUT', '/_control/health', { healthy });
	}

	// How long Microsoft takes to answer the bridge's calls.
	async setDelay(ms: number): Promise<void> {
		await this.#send('PUT', '/_control/delay', { ms });
	}

	async listIssuedTokens(): Promise<string[]> {
		const response = await fetch(`${this.#url}/_control/tokens`);
		return issuedTokens.parse(await response.json()).tokens;
	}

	async listSubscriptions(): Promise<SimulatedSubscription[]> {
		const response = await fetch(`${this.#url}/_control/subscriptions`);
		return subscriptions.parse(await response.json()).subscriptions;
	}

	// Posts a change notification for a new message, with another client state if given.
	async notify(subscriptionId: string, clientState: string | null = null): Promise<Delivery> {
		const response = await this.#send(
			'POST',
			`/_control/subscriptions/${encodeURIComponent(subscriptionId)}/notifications`,
			{ clientState }
		);
		return delivery.parse(await response.json());
	}

	async sendLifecycleEvent(subscriptionId: string, event: LifecycleEvent): Promise<Delivery> {
		const response = await this.#send(
			'POST',
			`/_control/subscriptions/${encodeURIComponent(subscriptionId)}/lifecycle`,
			{ event }
		);
		return delivery.parse(await response.json());
	}

	// Drops the subscription without telling the bridge: its next renewal gets 404.
	async forgetSubscription(subscriptionId: string): Promise<void> {
		const path = `/_control/subscriptions/${encodeURIComponent(subscriptionId)}`;
		const response = await fetch(`${this.#url}${path}`, { method: 'DELETE' });
		if (!response.ok) throw new Error(`DELETE ${path} answered ${response.status}`);
	}

	async #send(method: string, path: string, body: object): Promise<Response> {
		const response = await fetch(`${this.#url}${path}`, {
			method,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
		return response;
	}
}

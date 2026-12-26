import type { Page } from '@playwright/test';

// What a journey changes of the platform's answer to the read of an organization's tenants, in the
// browser, for a state that the stack cannot give while its other journeys run on it: a tenant that a
// session set up, which alone the platform tells the optional permissions of. The stack connects its
// tenants by the admin API and by hand, so that no session wrote a record for them; the platform's
// own tests pin what a session records (test/platform-optional-consents.test.ts), and these journeys
// are about what the console shows of it, in each language.

type JsonObject = Record<string, unknown>;

const TENANTS_READ = /\/console\/api\/organizations\/[^/]+\/tenants$/;

function toObject(value: unknown): JsonObject {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error('The platform did not answer an object');
	}
	return Object.fromEntries(Object.entries(value));
}

function withConsents(tenant: unknown, consents: readonly string[]): JsonObject {
	return { ...toObject(tenant), optionalConsents: consents };
}

// The platform's answer with every tenant as a session that found the permissions given set it up.
function withOptionalConsents(answer: JsonObject, consents: readonly string[]): JsonObject {
	const tenants = toObject(answer['tenants']);
	const { home, partners } = tenants;
	return {
		...answer,
		tenants: {
			...tenants,
			home: home === null ? null : withConsents(home, consents),
			partners: Array.isArray(partners)
				? partners.map((partner: unknown) => withConsents(partner, consents))
				: []
		}
	};
}

// Has every pending connection URL that the page reads from now on expire at the time given, which the
// stack cannot choose: it gives each URL a week.
export async function answerExpiryOfConnections(page: Page, expiresAt: string): Promise<void> {
	await page.route(TENANTS_READ, async (route) => {
		const response = await route.fetch();
		const answer = toObject(await response.json());
		const connections = Array.isArray(answer['connections']) ? answer['connections'] : [];
		await route.fulfill({
			response,
			json: {
				...answer,
				connections: connections.map((connection: unknown) => ({
					...toObject(connection),
					expiresAt
				}))
			}
		});
	});
}

// Gives the page the platform's read of the tenants as it answers it, with the optional permissions
// that the journey last told on each tenant, or none told while it tells nothing. The journey tells
// them with the function it gets back, and the page's refresh reads the tenants again with what it
// told.
export async function answerOptionalConsentsOfTenants(
	page: Page
): Promise<(consents: readonly string[] | null) => void> {
	let told: readonly string[] | null = null;
	await page.route(TENANTS_READ, async (route) => {
		const response = await route.fetch();
		const answer = toObject(await response.json());
		await route.fulfill({
			response,
			json: told === null ? answer : withOptionalConsents(answer, told)
		});
	});
	return (consents) => {
		told = consents;
	};
}

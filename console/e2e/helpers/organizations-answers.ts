import type { Page } from '@playwright/test';

// What a journey changes of the platform's answer to the read of the organizations, in the browser,
// for a state that the stack cannot give while its other journeys run on it: a bridge that runs and
// whose process does not answer. The platform gives no count of links where no process of a bridge
// answers (`fetchLinkCount`, src/platform/bridges/links.ts), which its black-box test pins for a
// bridge that waits or whose creation stopped (test/platform-console-organizations.test.ts), and
// these journeys are about what the console shows of it, in each language.

type JsonObject = Record<string, unknown>;

const ORGANIZATIONS_READ = /\/console\/api\/organizations$/;

// What the platform answers of the bridge of an organization, in place of what it would: the state
// the bridge is in, and its count of links, null where no process of it answers.
export interface BridgeAnswer {
	readonly state: string;
	readonly links: number | null;
}

function toObject(value: unknown): JsonObject {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error('The platform did not answer an object');
	}
	return Object.fromEntries(Object.entries(value));
}

// The platform's answer with the bridge of one organization as it is told, and every other as it is.
function withBridgeOf(
	answer: JsonObject,
	organizationId: string,
	bridge: BridgeAnswer
): JsonObject {
	const organizations: unknown = answer['organizations'];
	return {
		...answer,
		organizations: Array.isArray(organizations)
			? organizations.map((organization: unknown) => {
					const read = toObject(organization);
					return read['id'] === organizationId
						? { ...read, bridge: { ...toObject(read['bridge']), ...bridge } }
						: read;
				})
			: []
	};
}

// Gives the page the platform's read of the organizations as it answers it, with the bridge of one
// organization as the journey last told it. The journey tells it with the function it gets back,
// and the page's refresh reads the organizations again with what it told.
export async function answerBridgeOfOrganization(
	page: Page,
	organizationId: string
): Promise<(answer: BridgeAnswer) => void> {
	let told: BridgeAnswer | null = null;
	await page.route(ORGANIZATIONS_READ, async (route) => {
		const response = await route.fetch();
		const answer = toObject(await response.json());
		await route.fulfill({
			response,
			json: told === null ? answer : withBridgeOf(answer, organizationId, told)
		});
	});
	return (answer) => {
		told = answer;
	};
}

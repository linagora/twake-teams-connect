import type { APIResponse, Page } from '@playwright/test';

// What a journey changes of the platform's answers, in the browser, for the states that the stack
// cannot give: a directory that does not answer, a bridge that does not start again with a change.
// The platform's own answers have their black-box tests (test/platform-console-allowlist.test.ts),
// and these journeys are about what the console shows of each of them, in each language.

type JsonObject = Record<string, unknown>;

const ALLOWLIST_READ = /\/console\/api\/organizations\/[^/]+\/allowlist$/;
const ENTRY_CHANGE = /\/console\/api\/organizations\/[^/]+\/allowlist\/[^/]+$/;
export const DIRECTORY_SEARCH = /\/console\/api\/organizations\/[^/]+\/directory\?/;

function toObject(value: unknown): JsonObject {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error('The platform did not answer an object');
	}
	return Object.fromEntries(Object.entries(value));
}

async function readObject(response: APIResponse): Promise<JsonObject> {
	return toObject(await response.json());
}

// How the platform answers the read of an allowlist when the directory is in this state: it names no
// one, and says so.
export function withDirectory(
	state: 'unavailable' | 'unknown' | 'unconfigured'
): (answer: JsonObject) => JsonObject {
	return (answer) => {
		const entries: unknown = answer['entries'];
		return {
			...answer,
			directory: state,
			entries: Array.isArray(entries)
				? entries.map((entry: unknown) => ({ ...toObject(entry), person: { state: 'unknown' } }))
				: []
		};
	};
}

// How the platform answers it when the account of the person of an entry is disabled.
export function withDisabledPerson(matrixUserId: string): (answer: JsonObject) => JsonObject {
	return (answer) => {
		const entries: unknown = answer['entries'];
		return {
			...answer,
			entries: Array.isArray(entries)
				? entries.map((entry: unknown) => {
						const read = toObject(entry);
						return read['matrixUserId'] === matrixUserId
							? { ...read, person: { ...toObject(read['person']), status: 'disabled' } }
							: read;
					})
				: []
		};
	};
}

// How the platform answers it for a bridge in this state.
export function withBridge(state: string): (answer: JsonObject) => JsonObject {
	return (answer) => ({ ...answer, bridge: { state } });
}

// How the platform answers it for an allowlist that no one is on.
export function withoutEntries(answer: JsonObject): JsonObject {
	return { ...answer, entries: [] };
}

// Gives the page the platform's read of the allowlist as it answers it, with `change` made to it.
export async function changeAllowlistRead(
	page: Page,
	change: (answer: JsonObject) => JsonObject
): Promise<void> {
	await page.route(ALLOWLIST_READ, async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: change(await readObject(response)) });
	});
}

// Makes the platform not answer the first reads of the allowlist, as one that is down does, and
// answer the ones after them. The console asks again twice before it says so.
export async function failAllowlistRead(page: Page, failures: number): Promise<void> {
	let failed = 0;
	await page.route(ALLOWLIST_READ, async (route) => {
		if (failed >= failures) {
			await route.fallback();
			return;
		}
		failed += 1;
		await route.fulfill({ status: 500, json: { error: 'unavailable' } });
	});
}

// What the platform answers to the change of an entry, in place of the one that it would: a status
// and a body, or no answer at all.
export type EntryAnswer =
	{ readonly status: number; readonly body: JsonObject } | { readonly status: null };

export async function answerEntryChange(page: Page, answer: EntryAnswer): Promise<void> {
	await page.route(ENTRY_CHANGE, async (route) => {
		if (route.request().method() !== 'PUT') {
			await route.fallback();
			return;
		}
		if (answer.status === null) {
			await route.abort('connectionrefused');
			return;
		}
		await route.fulfill({ status: answer.status, json: answer.body });
	});
}

// What the platform answers to a search of the directory, in place of the one that it would.
export async function answerDirectorySearch(
	page: Page,
	answer: { readonly status: number; readonly body: JsonObject }
): Promise<void> {
	await page.route(DIRECTORY_SEARCH, async (route) => {
		await route.fulfill({ status: answer.status, json: answer.body });
	});
}

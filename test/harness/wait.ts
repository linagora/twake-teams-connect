import { setTimeout as sleep } from 'node:timers/promises';

export interface WaitOptions {
	readonly timeoutMs?: number;
	readonly intervalMs?: number;
}

type Present = object | string | number | boolean;

export async function waitForValue<T extends Present>(
	fetchValue: () => Promise<T | null>,
	description: string,
	options: WaitOptions = {}
): Promise<T> {
	const deadline = Date.now() + (options.timeoutMs ?? 20_000);
	let lastError: unknown = null;
	while (Date.now() < deadline) {
		try {
			const value = await fetchValue();
			if (value !== null) return value;
		} catch (error: unknown) {
			lastError = error;
		}
		await sleep(options.intervalMs ?? 200);
	}
	throw new Error(`Timed out waiting for ${description}`, { cause: lastError });
}

export async function waitUntil(
	isDone: () => Promise<boolean>,
	description: string,
	options: WaitOptions = {}
): Promise<void> {
	await waitForValue(async () => ((await isDone()) ? true : null), description, options);
}

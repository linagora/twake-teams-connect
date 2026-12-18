// Runs the work on each bridge one after the other, in the platform's one process (ADR 0009).
export interface BridgeLocks {
	run<T>(bridgeId: string, work: () => Promise<T>): Promise<T>;
}

export function makeBridgeLocks(): BridgeLocks {
	// Each bridge's last work, which ends once that work ends, whether it fails or not.
	const lasts = new Map<string, Promise<void>>();
	return {
		run: async <T>(bridgeId: string, work: () => Promise<T>): Promise<T> => {
			const previous = lasts.get(bridgeId);
			let release = (): void => undefined;
			const last = new Promise<void>((resolve) => {
				release = resolve;
			});
			lasts.set(bridgeId, last);
			try {
				await previous;
				return await work();
			} finally {
				release();
				if (lasts.get(bridgeId) === last) lasts.delete(bridgeId);
			}
		}
	};
}

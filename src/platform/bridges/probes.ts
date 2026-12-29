export type BridgeProbe = 'live' | 'ready';

// Whether a bridge's probe passes, asked on its own port: no kubelet asks the platform's bridges
// theirs.
export async function isProbePassing(
	httpPort: number,
	probe: BridgeProbe,
	timeoutMs: number
): Promise<boolean> {
	try {
		const answer = await fetch(`http://127.0.0.1:${httpPort}/health/${probe}`, {
			signal: AbortSignal.timeout(timeoutMs)
		});
		return answer.ok;
	} catch {
		return false;
	}
}

import type { Metrics } from '../../infra/metrics.js';
import type { MessageDirection } from './schema.js';

// A message shows on the other side now. The time it took goes from one clock to another, which may
// be a moment behind.
export function observeCrossing(
	metrics: Metrics,
	direction: MessageDirection,
	postedAt: Date
): void {
	const seconds = (Date.now() - postedAt.getTime()) / 1_000;
	metrics.messageCrossings.observe({ direction }, Math.max(0, seconds));
}

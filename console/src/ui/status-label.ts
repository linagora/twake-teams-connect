import type { StatusTone } from '@/ds/StatusChip/StatusChip';

// How a state is worded and what its chip's tone says: the tone only backs the words up, which
// carry the state alone for the people who do not see it.
export interface StatusLabel {
	readonly text: string;
	readonly tone: StatusTone;
}

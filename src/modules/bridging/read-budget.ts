import type { DailyCopies } from './daily-copies.js';

// Whether the time that the handling of one notification may take is used (inbox/worker.ts).
export type IsOutOfTime = () => boolean;

export type UnreadReason = 'too many' | 'out of time' | 'day used';

// The images or files of a message that were not read, and why.
export interface Unread {
	readonly count: number;
	readonly reason: UnreadReason;
}

// How many images or files of one message the bridge reads: at most a bound, and only while the
// time of the notification it handles lasts and its chat's day still takes some. The others are told
// as not shown, with no call to Microsoft, so that a message cannot hold the inbox for the time its
// attachments would take.
export interface ReadBudget {
	// Whether one more may be read, which a used time or a used day makes final.
	readonly hasLeft: () => boolean;
	// Takes one read of the budget, or tells there is none left.
	readonly take: () => boolean;
	// What was left unread of the total, or null when all were read.
	readonly summarize: (total: number) => Unread | null;
}

export function makeReadBudget(
	maxReads: number,
	isOutOfTime: IsOutOfTime,
	copies: DailyCopies
): ReadBudget {
	let reads = 0;
	let isTimeUsed = false;
	const isDayUsed = (): boolean => copies.getLeft() === 0;
	const hasLeft = (): boolean => {
		isTimeUsed ||= isOutOfTime();
		return !isTimeUsed && !isDayUsed() && reads < maxReads;
	};
	const findReason = (): UnreadReason => {
		if (isTimeUsed) return 'out of time';
		return isDayUsed() ? 'day used' : 'too many';
	};
	return {
		hasLeft,
		take: () => {
			if (!hasLeft()) return false;
			reads += 1;
			return true;
		},
		summarize: (total) => (total > reads ? { count: total - reads, reason: findReason() } : null)
	};
}

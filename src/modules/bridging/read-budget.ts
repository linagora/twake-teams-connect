// Whether the time that the handling of one notification may take is used (inbox/worker.ts).
export type IsOutOfTime = () => boolean;

export type UnreadReason = 'too many' | 'out of time';

// The images or files of a message that were not read, and why.
export interface Unread {
	readonly count: number;
	readonly reason: UnreadReason;
}

// How many images or files of one message the bridge reads: at most a bound, and only while the
// time of the notification it handles lasts. The others are told as not shown, with no call to
// Microsoft, so that a message cannot hold the inbox for the time its attachments would take.
export interface ReadBudget {
	// Whether one more may be read, which a used time makes final.
	readonly hasLeft: () => boolean;
	// Takes one read of the budget, or tells there is none left.
	readonly take: () => boolean;
	// What was left unread of the total, or null when all were read.
	readonly summarize: (total: number) => Unread | null;
}

export function makeReadBudget(maxReads: number, isOutOfTime: IsOutOfTime): ReadBudget {
	let reads = 0;
	let isTimeUsed = false;
	const hasLeft = (): boolean => {
		isTimeUsed ||= isOutOfTime();
		return !isTimeUsed && reads < maxReads;
	};
	return {
		hasLeft,
		take: () => {
			if (!hasLeft()) return false;
			reads += 1;
			return true;
		},
		summarize: (total) =>
			total > reads
				? { count: total - reads, reason: isTimeUsed ? 'out of time' : 'too many' }
				: null
	};
}

import { reportError, summarizeError, type LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { ChangeListener } from './creation.js';
import type { BridgeRow } from './store.js';
import type { ChangeResult } from './tenants-and-allowlist.js';

// What a change of a bridge comes to once it ended: its kind says how.
export interface TaggedResult {
	readonly kind: string;
}

// How a change of a bridge comes to a caller that answers before it ends: the change is saved, and
// the rest goes on in the bridge's turn, which for a bridge that gets its home tenant takes the
// control plane's update, minutes, where a browser's call and the Ingress give up after seconds; or
// the change ended before it saved anything, refused or failed.
export type UntilSaved<Result extends TaggedResult = ChangeResult> =
	| { readonly kind: 'saved'; readonly bridge: BridgeRow }
	| { readonly kind: 'ended'; readonly result: Result };

// The log lines that tell, by the caller's own words, how the change ended after the answer.
export interface EndLogWords<Result extends TaggedResult = ChangeResult> {
	readonly made: string;
	readonly notReady: string;
	readonly failed: string;
	readonly notReported: string;
	// The kind of result that tells the change was made, `changed` unless the caller says another:
	// a creation's is `created`.
	readonly madeKind?: Result['kind'];
}

// What a change comes to once it ended: its result, or the failure nobody expected that ended it.
type ChangeEnd<Result extends TaggedResult> =
	| { readonly kind: 'ended'; readonly result: Result }
	| { readonly kind: 'threw'; readonly error: unknown };

async function settleChange<Result extends TaggedResult>(
	change: Promise<Result>
): Promise<ChangeEnd<Result>> {
	try {
		return { kind: 'ended', result: await change };
	} catch (error: unknown) {
		return { kind: 'threw', error };
	}
}

async function awaitSaved(
	saved: Promise<BridgeRow>
): Promise<{ readonly kind: 'saved'; readonly bridge: BridgeRow }> {
	return { kind: 'saved', bridge: await saved };
}

// Runs a change and gives back once it is saved, or once it ended without saving. What it does
// after that is logged by its ids, and reaches the trace through the change itself: the bridge's
// state tells where it stands. A failure that nobody expected before the save is thrown, for the
// caller to answer as it answers any.
export async function runUntilSaved<Result extends TaggedResult>(
	logger: Logger,
	ids: LogIds,
	run: (listener: ChangeListener) => Promise<Result>,
	words: EndLogWords<Result>
): Promise<UntilSaved<Result>> {
	const saved = Promise.withResolvers<BridgeRow>();
	const end = settleChange(run({ onSaved: saved.resolve }));
	const first = await Promise.race([awaitSaved(saved.promise), end]);
	if (first.kind === 'threw') throw first.error;
	if (first.kind === 'saved') {
		reportEnd(logger, end, ids, words).catch((error: unknown) => {
			logger.error({ ...ids, error: summarizeError(error) }, words.notReported);
		});
	}
	return first;
}

// What a change that goes on after the answer comes to, which nobody waits for: it is logged, and a
// failure nobody expected is reported. It never rejects.
async function reportEnd<Result extends TaggedResult>(
	logger: Logger,
	end: Promise<ChangeEnd<Result>>,
	ids: LogIds,
	words: EndLogWords<Result>
): Promise<void> {
	const ended = await end;
	if (ended.kind === 'threw') {
		reportError(logger, ended.error, ids, words.failed);
	} else if (ended.result.kind === (words.madeKind ?? 'changed')) {
		logger.info(ids, words.made);
	} else {
		logger.warn({ ...ids, change: ended.result.kind }, words.notReady);
	}
}

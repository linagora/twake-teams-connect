import type { DatabaseHandle } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { makeRepeatedRefusals, type RepeatedRefusals } from './repeats.js';
import {
	saveTraceRecord,
	type NewTraceRecord,
	type TraceAction,
	type TraceAuthor
} from './store.js';

export type TraceDeps = Pick<BridgeRunnerDeps, 'database' | 'logger'>;

// The refusals met lately, for the platform's one database: a trace's callers share no object but the
// database's handle.
const refusalsOfDatabase = new WeakMap<DatabaseHandle, RepeatedRefusals>();

function findRepeatedRefusals(database: DatabaseHandle): RepeatedRefusals {
	let refusals = refusalsOfDatabase.get(database);
	if (refusals === undefined) {
		refusals = makeRepeatedRefusals();
		refusalsOfDatabase.set(database, refusals);
	}
	return refusals;
}

// The admin API trusts its token alone, which the command line holds: a change made through it
// has the command line as its author.
export const COMMAND_LINE: TraceAuthor = {
	kind: 'command-line',
	application: 'command-line',
	role: null
};

// Records a change once it ended, with its author, in one call. A change that is made stays made
// whatever happens to its record, so that a record that cannot be written is reported, and never
// fails the change's answer. A refusal that a person met lately, for the same thing, is not
// recorded again (repeats.ts).
export async function recordChange(
	deps: TraceDeps,
	author: TraceAuthor,
	record: NewTraceRecord
): Promise<void> {
	await recordDescribedChange(deps, author, record.action, () => record);
}

// The same, for a change whose record takes a read of its own to describe, and which may turn out to
// be none: a description that is null records nothing.
export async function recordDescribedChange(
	deps: TraceDeps,
	author: TraceAuthor,
	action: TraceAction,
	describe: () => Promise<NewTraceRecord | null> | NewTraceRecord | null
): Promise<void> {
	let record: NewTraceRecord | null = null;
	try {
		record = await describe();
		if (record === null) return;
		const claim = findRepeatedRefusals(deps.database).claim(author, record);
		if (claim === null) return;
		try {
			await saveTraceRecord(deps.database, author, record);
		} catch (error: unknown) {
			claim.release();
			throw error;
		}
	} catch (error: unknown) {
		reportError(deps.logger, error, makeLostRecordIds(action, record), 'change not recorded');
	}
}

// What the report of a lost record says of it, by ids alone, so that it can be rebuilt: the change,
// how it ended, and the organization and bridge it names.
function makeLostRecordIds(action: TraceAction, record: NewTraceRecord | null): LogIds {
	const ids: Record<string, string> = { action };
	if (record === null) return ids;
	ids['outcome'] = record.outcome;
	if (record.organizationId !== null) ids['organization'] = record.organizationId;
	const bridge = record.targets.find(({ kind }) => kind === 'bridge');
	if (bridge !== undefined) ids['bridge'] = bridge.id;
	return ids;
}

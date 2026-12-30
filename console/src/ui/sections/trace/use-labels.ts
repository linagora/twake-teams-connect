import {
	findTraceAction,
	findTraceOutcome,
	findTraceTargetChange,
	findTraceTargetKind,
	type TraceAction,
	type TraceOutcome,
	type TraceRecord,
	type TraceTarget,
	type TraceTargetChange,
	type TraceTargetKind
} from '@/domain/trace';
import type { StatusTone } from '@/ds/StatusChip/StatusChip';
import type { MessageKey } from '@/ui/i18n/messages';
import { useMessages, type Messages } from '@/ui/i18n/use-messages';
import type { StatusLabel } from '@/ui/status-label';

const ACTION_KEYS: Readonly<Record<TraceAction, MessageKey>> = {
	'bridge.create': 'trace.action.bridgeCreate',
	'bridge.delete': 'trace.action.bridgeDelete',
	'tenants.set': 'trace.action.tenantsSet',
	'allowlist.set': 'trace.action.allowlistSet',
	'agreement.accept': 'trace.action.agreementAccept',
	'connection.ask': 'trace.action.connectionAsk',
	'connection.revoke': 'trace.action.connectionRevoke',
	'connection.use': 'trace.action.connectionUse',
	'tenant.setup': 'trace.action.tenantSetup'
};

// How an outcome is worded and what its chip's tone says, which only backs the words up: a refusal
// is a change the platform did not make, and a failure one it began and did not end.
const OUTCOME_LABELS: Readonly<Record<TraceOutcome, { key: MessageKey; tone: StatusTone }>> = {
	done: { key: 'trace.outcome.done', tone: 'success' },
	invalid: { key: 'trace.outcome.invalid', tone: 'warning' },
	'not found': { key: 'trace.outcome.notFound', tone: 'warning' },
	'agreement required': { key: 'trace.outcome.agreementRequired', tone: 'warning' },
	'not running': { key: 'trace.outcome.notRunning', tone: 'warning' },
	exists: { key: 'trace.outcome.exists', tone: 'warning' },
	failed: { key: 'trace.outcome.failed', tone: 'error' }
};

const TARGET_KIND_KEYS: Readonly<Record<TraceTargetKind, MessageKey>> = {
	bridge: 'trace.target.bridge',
	tenant: 'trace.target.tenant',
	'matrix-user': 'trace.target.matrixUser'
};

const TARGET_CHANGE_KEYS: Readonly<Record<TraceTargetChange, MessageKey>> = {
	added: 'trace.change.added',
	changed: 'trace.change.changed',
	removed: 'trace.change.removed'
};

// The words of a name the console knows, or the platform's own where a later platform gave one it
// does not.
function wordOf<Name extends string>(
	t: Messages['t'],
	keys: Readonly<Record<Name, MessageKey>>,
	known: Name | null,
	platformWord: string
): string {
	return known === null ? platformWord : t(keys[known]);
}

export interface TraceLabels {
	// The change as a person reads it.
	readonly action: (record: TraceRecord) => string;
	readonly outcome: (record: TraceRecord) => StatusLabel;
	// What a change did to a target: its kind, and what it did to it if it did.
	readonly target: (target: TraceTarget) => string;
}

export function useTraceLabels(): TraceLabels {
	const { t } = useMessages();
	return {
		action: (record) => wordOf(t, ACTION_KEYS, findTraceAction(record), record.action),
		outcome: (record) => {
			const outcome = findTraceOutcome(record);
			if (outcome === null) {
				return { text: t('trace.outcome.other', { outcome: record.outcome }), tone: 'neutral' };
			}
			const { key, tone } = OUTCOME_LABELS[outcome];
			return { text: t(key), tone };
		},
		target: (target) => {
			const kind = wordOf(t, TARGET_KIND_KEYS, findTraceTargetKind(target), target.kind);
			if (target.change === null) return kind;
			const change = wordOf(t, TARGET_CHANGE_KEYS, findTraceTargetChange(target), target.change);
			return t('trace.target.line', { kind, change });
		}
	};
}

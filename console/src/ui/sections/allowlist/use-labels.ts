import type { FailedChange, LinkState, RefusalCode } from '@/domain/allowlist';
import type { MessageKey } from '@/ui/i18n/messages';
import { useDateFormats } from '@/ui/i18n/use-date-format';
import { useMessages } from '@/ui/i18n/use-messages';
import { useStepLabels } from '@/ui/i18n/use-step-labels';
import { useOrganizationLabels } from '@/ui/sections/organizations/use-labels';
import type { StatusLabel } from '@/ui/status-label';

// The word of each of the bridge's refusals, which the console says in the language of the person
// and not in the platform's.
const REFUSAL_KEYS: Readonly<Record<RefusalCode, MessageKey>> = {
	'invalid email': 'allowlist.refused.invalidEmail',
	'email taken': 'allowlist.refused.emailTaken',
	'no tenant': 'allowlist.refused.noTenant',
	'unknown tenant': 'allowlist.refused.unknownTenant',
	'foreign account': 'allowlist.refused.foreignAccount',
	malformed: 'allowlist.refused.other',
	other: 'allowlist.refused.other'
};

export interface AllowlistLabels {
	readonly link: (link: LinkState) => StatusLabel;
	// What a change that did not end in the bridge running with it says, one sentence for each
	// reason. A refusal says the bridge's reasons, each in a sentence of its own.
	readonly failure: (change: FailedChange) => {
		readonly title: string | null;
		readonly reasons: readonly string[];
	};
}

export function useAllowlistLabels(): AllowlistLabels {
	const { t } = useMessages();
	const { formatDateTime } = useDateFormats();
	const organizationLabels = useOrganizationLabels();
	const steps = useStepLabels();
	return {
		link: (link) => {
			switch (link.state) {
				case 'made':
					return { text: t('allowlist.link.made'), tone: 'success' };
				case 'broken':
					return {
						text: t('allowlist.link.broken', { date: formatDateTime(link.brokenAt) }),
						tone: 'error'
					};
				case 'not made':
					return { text: t('allowlist.link.notMade'), tone: 'neutral' };
			}
		},
		failure: (change) => {
			switch (change.kind) {
				case 'refused':
					return {
						title: t('allowlist.refused.title'),
						reasons: [...new Set(change.codes.map((code) => t(REFUSAL_KEYS[code])))]
					};
				case 'not found':
					return { title: null, reasons: [t('allowlist.failure.notFound')] };
				case 'not listed':
					return { title: null, reasons: [t('allowlist.failure.notListed')] };
				case 'not running':
					return {
						title: null,
						reasons: [
							t('allowlist.failure.notRunning', {
								state: organizationLabels.bridge({ state: change.state }).text
							})
						]
					};
				case 'directory unavailable':
					return { title: null, reasons: [t('allowlist.failure.directory')] };
				case 'failed':
					return {
						title: null,
						reasons: [
							t(change.isSaved ? 'allowlist.failure.stepSaved' : 'allowlist.failure.stepNotSaved'),
							steps.failedAt(change.step)
						]
					};
			}
		}
	};
}

import type { ReactElement } from 'react';

import { Alert } from '@linagora/twake-mui';

import type { Allowlist } from '@/domain/allowlist';
import { findBridgeState } from '@/domain/organization';
import type { MessageKey } from '@/ui/i18n/messages';
import { useMessages } from '@/ui/i18n/use-messages';
import { useOrganizationLabels } from '@/ui/sections/organizations/use-labels';

export interface AllowlistNoticesProps {
	readonly allowlist: Allowlist;
}

const DIRECTORY_KEYS: Readonly<Record<'unavailable' | 'unknown' | 'unconfigured', MessageKey>> = {
	unavailable: 'allowlist.directory.unavailable',
	unknown: 'allowlist.directory.unknown',
	unconfigured: 'allowlist.directory.unconfigured'
};

interface BridgeNotice {
	readonly severity: 'info' | 'warning';
	readonly text: string;
}

// What the screen says besides the entries when the allowlist cannot be changed, or only in part:
// the bridge does not run, or keeps stopping, or the directory does not tell who the people are.
export function AllowlistNotices({ allowlist }: AllowlistNoticesProps): ReactElement {
	const { t } = useMessages();
	const organizationLabels = useOrganizationLabels();
	const { bridge, directory } = allowlist;
	const findBridgeNotice = (): BridgeNotice | null => {
		if (bridge === null) return { severity: 'info', text: t('allowlist.bridge.none') };
		switch (findBridgeState(bridge)) {
			case 'running':
				return null;
			case 'waiting for its home tenant':
				return { severity: 'info', text: t('allowlist.bridge.waiting') };
			case 'failing':
				return { severity: 'warning', text: t('allowlist.bridge.failing') };
			default:
				return {
					severity: 'info',
					text: t('allowlist.bridge.notRunning', { state: organizationLabels.bridge(bridge).text })
				};
		}
	};
	const bridgeNotice = findBridgeNotice();
	return (
		<>
			{bridgeNotice === null ? null : (
				<Alert
					severity={bridgeNotice.severity}
					className="u-mb-1"
					data-testid="allowlist-bridge-notice"
				>
					{bridgeNotice.text}
				</Alert>
			)}
			{directory === 'available' ? null : (
				<Alert severity="warning" className="u-mb-1" data-testid="allowlist-directory-notice">
					{t(DIRECTORY_KEYS[directory])}
				</Alert>
			)}
		</>
	);
}

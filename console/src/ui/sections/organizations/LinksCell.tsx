import type { ReactElement } from 'react';

import { computeBridgeLinks, type Bridge } from '@/domain/organization';
import { useMessages } from '@/ui/i18n/use-messages';
import { useNumberFormat } from '@/ui/i18n/use-number-format';

export interface LinksCellProps {
	readonly bridge: Bridge;
}

// The links of the organization's bridge: their count when its process answers, and else in words
// that tell a bridge with no link from one whose links the platform cannot tell.
export function LinksCell({ bridge }: LinksCellProps): ReactElement {
	const { t } = useMessages();
	const formatNumber = useNumberFormat();
	const links = computeBridgeLinks(bridge);
	switch (links.kind) {
		case 'counted':
			return <>{formatNumber(links.count)}</>;
		case 'none':
			return <>{t('organizations.noLink')}</>;
		case 'unknown':
			return <>{t('organizations.unknown')}</>;
	}
}

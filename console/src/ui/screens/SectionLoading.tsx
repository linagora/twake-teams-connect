import type { ReactElement } from 'react';

import { CircularProgress, Typography } from '@linagora/twake-mui';

import { useMessages } from '@/ui/i18n/use-messages';

// What a section shows while it reads what it is about, inside the console's layout: the page's own
// main landmark is the layout's.
export function SectionLoading(): ReactElement {
	const { t } = useMessages();
	return (
		<div role="status" className="u-ta-center u-pv-3" data-testid="section-loading">
			<CircularProgress aria-hidden="true" />
			<Typography>{t('common.loading')}</Typography>
		</div>
	);
}

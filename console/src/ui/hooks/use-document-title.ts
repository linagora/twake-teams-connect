import { useEffect } from 'react';

import { useMessages } from '@/ui/i18n/use-messages';

// Each view names itself in the window's title: `<view> - Twake Teams Connect`.
export function useDocumentTitle(view: string): void {
	const { t } = useMessages();
	const appName = t('app.name');
	useEffect(() => {
		document.title = `${view} - ${appName}`;
	}, [view, appName]);
}

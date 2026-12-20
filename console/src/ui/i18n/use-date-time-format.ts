import { useMemo } from 'react';

import { useMessages } from '@/ui/i18n/use-messages';

// A date and a time as the console's language writes them, with the zone they are shown in, since
// a record of the trace is read where it was not written.
export function useDateTimeFormat(): (iso: string) => string {
	const { lang } = useMessages();
	const format = useMemo(
		() => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'long' }),
		[lang]
	);
	return (iso) => format.format(new Date(iso));
}

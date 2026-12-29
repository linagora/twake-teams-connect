import { useMemo } from 'react';

import { useMessages } from '@/ui/i18n/use-messages';
import { writeDate } from '@/ui/i18n/write-date';

export interface DateFormats {
	// A day and a time as the console's language writes them, in the browser's time zone.
	readonly formatDateTime: (iso: string) => string;
	// A day alone.
	readonly formatDay: (iso: string) => string;
	// A time of day alone.
	readonly formatTime: (iso: string) => string;
}

// Times as the console's language writes them: the platform tells them in ISO 8601. A person reads
// the allowlist's where they work, so that none of them names its zone, as the trace's, which is
// read where it was not written, does (`use-date-time-format.ts`).
export function useDateFormats(): DateFormats {
	const { lang } = useMessages();
	return useMemo(() => {
		const dateTime = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' });
		const day = new Intl.DateTimeFormat(lang, { dateStyle: 'long' });
		const time = new Intl.DateTimeFormat(lang, { timeStyle: 'short' });
		return {
			formatDateTime: (iso) => writeDate(dateTime, lang, iso),
			formatDay: (iso) => writeDate(day, lang, iso),
			formatTime: (iso) => time.format(new Date(iso))
		};
	}, [lang]);
}

import { useMemo } from 'react';

import { useMessages } from '@/ui/i18n/use-messages';
import { writeDate } from '@/ui/i18n/write-date';

export interface DateTimeFormatOptions {
	// The zone the time is written in: the browser's, unless a section's two readers are in zones
	// that differ and need one time to speak of.
	readonly timeZone?: string;
	readonly dateStyle?: 'medium' | 'long';
}

// A date and a time as the console's language writes them, with the zone they are shown in, since
// a record of the trace is read where it was not written.
export function useDateTimeFormat({ timeZone, dateStyle = 'medium' }: DateTimeFormatOptions = {}): (
	iso: string
) => string {
	const { lang } = useMessages();
	const format = useMemo(
		() =>
			new Intl.DateTimeFormat(lang, {
				dateStyle,
				timeStyle: 'long',
				...(timeZone === undefined ? {} : { timeZone })
			}),
		[lang, timeZone, dateStyle]
	);
	return (iso) => writeDate(format, lang, iso);
}

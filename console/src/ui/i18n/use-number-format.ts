import { useMemo } from 'react';

import { useMessages } from '@/ui/i18n/use-messages';

// A number as the console's language writes it.
export function useNumberFormat(): (value: number) => string {
	const { lang } = useMessages();
	const format = useMemo(() => new Intl.NumberFormat(lang), [lang]);
	return (value) => format.format(value);
}

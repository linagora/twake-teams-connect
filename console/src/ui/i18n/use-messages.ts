import { useI18n } from 'twake-i18n';

import { LANGUAGES, type Language, type MessageKey } from '@/ui/i18n/messages';

export interface Messages {
	readonly t: (key: MessageKey, values?: Readonly<Record<string, string>>) => string;
	readonly lang: Language;
}

// twake-i18n's `t`, which takes a key of the English dictionary alone.
export function useMessages(): Messages {
	const { t, lang } = useI18n();
	return {
		t: (key, values) => t(key, values),
		lang: LANGUAGES.find((language) => language === lang) ?? 'en'
	};
}

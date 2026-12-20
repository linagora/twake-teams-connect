import type { ReactElement } from 'react';

import { useMessages } from '@/ui/i18n/use-messages';

export interface DomainListProps {
	readonly domains: readonly string[];
}

// Email domains as a sentence in the language, which keeps each domain whole whatever the width: a
// line breaks between them, never in one.
export function DomainList({ domains }: DomainListProps): ReactElement {
	const { lang } = useMessages();
	const parts = new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).formatToParts(
		domains
	);
	return (
		<>
			{parts.map((part, index) =>
				part.type === 'element' ? (
					<span key={`${String(index)}-${part.value}`} className="u-dib">
						{part.value}
					</span>
				) : (
					part.value
				)
			)}
		</>
	);
}

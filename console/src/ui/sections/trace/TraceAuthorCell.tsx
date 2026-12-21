import type { ReactElement } from 'react';

import type { TraceAuthor } from '@/domain/trace';
import { useMessages } from '@/ui/i18n/use-messages';
import { TraceIdentifier } from '@/ui/sections/trace/TraceIdentifier';

export interface TraceAuthorCellProps {
	readonly author: TraceAuthor;
}

// Who made a change: a person by their address, with their subject beneath when the SSO gave one,
// or the command line.
export function TraceAuthorCell({ author }: TraceAuthorCellProps): ReactElement {
	const { t } = useMessages();
	if (author.kind === 'command-line') return <>{t('trace.author.commandLine')}</>;
	return (
		<>
			{author.email}
			{author.subject === null ? null : <TraceIdentifier>{author.subject}</TraceIdentifier>}
		</>
	);
}

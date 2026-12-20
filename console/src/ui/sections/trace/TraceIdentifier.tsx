import type { ReactElement, ReactNode } from 'react';

import { Typography } from '@linagora/twake-mui';

export interface TraceIdentifierProps {
	readonly children: ReactNode;
}

// An id under a cell's text, in secondary words. It breaks anywhere (twake-css's `u-breakword`),
// since an id holds no space to break a line at, and a long one would stretch its column.
export function TraceIdentifier({ children }: TraceIdentifierProps): ReactElement {
	return (
		<Typography component="span" variant="body3" color="textSecondary" className="u-db u-breakword">
			{children}
		</Typography>
	);
}

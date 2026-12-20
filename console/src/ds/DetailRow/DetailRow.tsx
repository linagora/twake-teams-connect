import { Box, ListItem, Typography } from '@mui/material';
import type { ReactElement, ReactNode } from 'react';

// A row of a list that says what something is: its name, a line of details under it, and, at the
// row's end, labels. The text takes the room the labels leave and wraps where it does not, so that
// nothing is cut, down to a phone's width, where the labels go under it (WCAG 1.4.10). twake-mui's
// list item text cuts its lines with an ellipsis, and puts no label beside them
// (docs/twake-mui-gaps.md). To go upstream to twake-ui.
export interface DetailRowProps {
	readonly title: string;
	readonly details?: ReactNode;
	readonly aside?: ReactNode;
	// What goes under the row, on its whole width, as a block that opens.
	readonly footer?: ReactNode;
	readonly 'data-testid'?: string;
}

export function DetailRow({
	title,
	details,
	aside,
	footer,
	'data-testid': testId
}: DetailRowProps): ReactElement {
	return (
		<ListItem
			divider
			data-testid={testId}
			sx={(theme) => ({
				alignItems: 'center',
				flexWrap: 'wrap',
				gap: theme.spacing(1, 2),
				justifyContent: 'space-between',
				padding: theme.spacing(1.5, 3),
				'&:last-child': { borderBottom: 'none' }
			})}
		>
			<Box sx={{ flex: '1 1 14rem', minWidth: 0, overflowWrap: 'anywhere' }}>
				<Typography>{title}</Typography>
				{details === undefined ? null : (
					<Typography variant="body2" color="text.secondary">
						{details}
					</Typography>
				)}
			</Box>
			{aside === undefined ? null : (
				<Box sx={(theme) => ({ display: 'flex', flexWrap: 'wrap', gap: theme.spacing(1) })}>
					{aside}
				</Box>
			)}
			{footer === undefined ? null : <Box sx={{ flexBasis: '100%', minWidth: 0 }}>{footer}</Box>}
		</ListItem>
	);
}

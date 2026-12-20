import { Box, Divider, Paper, Typography } from '@mui/material';
import type { ReactElement, ReactNode } from 'react';

// A titled block of a page, framed: a heading, a line that says what the block shows, and what it
// holds, which may reach the frame's edges, as a list does. A region named by its heading, so that
// assistive technology lists the blocks of a page. twake-mui has no such block
// (docs/twake-mui-gaps.md). To go upstream to twake-ui.
export interface PanelProps {
	readonly title: string;
	// The heading's id, which names the region.
	readonly headingId: string;
	readonly description?: string;
	readonly children: ReactNode;
	readonly 'data-testid'?: string;
}

export function Panel({
	title,
	headingId,
	description,
	children,
	'data-testid': testId
}: PanelProps): ReactElement {
	return (
		<Paper
			component="section"
			variant="outlined"
			aria-labelledby={headingId}
			data-testid={testId}
			// Blocks side by side are as tall as the tallest.
			sx={{ height: '100%' }}
		>
			<Box sx={(theme) => ({ padding: theme.spacing(2, 3) })}>
				<Typography component="h2" variant="h5" id={headingId}>
					{title}
				</Typography>
				{description === undefined ? null : (
					<Typography variant="body2" color="text.secondary">
						{description}
					</Typography>
				)}
			</Box>
			<Divider />
			<Box>{children}</Box>
		</Paper>
	);
}

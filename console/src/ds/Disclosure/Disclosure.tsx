import { Box } from '@mui/material';
import type { ReactElement, ReactNode } from 'react';

// A block of a page that a person opens and closes to read more, under a line that says what it
// holds: the browser's own details and summary, which the keyboard and assistive technology know
// as they know a button that expands a region. twake-mui has no such block (docs/twake-mui-gaps.md).
// To go upstream to twake-ui.
export interface DisclosureProps {
	// What the block holds, in a line that opens it.
	readonly summary: string;
	readonly children: ReactNode;
	readonly 'data-testid'?: string | undefined;
}

export function Disclosure({
	summary,
	children,
	'data-testid': testId
}: DisclosureProps): ReactElement {
	return (
		<Box
			component="details"
			data-testid={testId}
			sx={(theme) => ({
				'& > summary': {
					cursor: 'pointer',
					color: theme.vars.palette.primary.main,
					fontWeight: theme.typography.fontWeightMedium,
					borderRadius: theme.shape.borderRadius,
					'&:focus-visible': {
						outline: `2px solid ${theme.vars.palette.primary.main}`,
						outlineOffset: theme.spacing(0.5)
					}
				}
			})}
		>
			<summary>{summary}</summary>
			<Box sx={(theme) => ({ paddingTop: theme.spacing(1) })}>{children}</Box>
		</Box>
	);
}

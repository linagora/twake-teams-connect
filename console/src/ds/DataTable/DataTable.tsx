import { Box, Paper, Table, TableBody, TableCell, TableHead, TableRow } from '@mui/material';
import type { ReactElement, ReactNode } from 'react';

// A table of records on a white surface, as an administration console lists them: a heading row, a
// line between the rows, and a width of its own, so that on a screen too narrow for its columns the
// table scrolls sideways inside a region that the keyboard reaches, and the page does not (WCAG
// 1.4.10 lets a data table scroll, 2.1.1 asks the keyboard to reach what scrolls, and axe's
// scrollable-region-focusable checks it). twake-mui lists on the page's own background, with no
// line, and has no region that scrolls and takes the focus (docs/twake-mui-gaps.md). To go upstream
// to twake-ui.
export interface DataTableProps {
	// What the table lists, which a screen reader announces as the region's name.
	readonly label: string;
	// The column headings, in order. The rows, given as children, hold one cell for each.
	readonly headings: readonly string[];
	// The `TableRow`s of the body.
	readonly children: ReactNode;
	// Whether the last column holds the rows' actions: its cells then keep to one line, since the
	// table lets the other columns give up their width before it does, and a button that wraps reads
	// as a different button from the others.
	readonly hasActionsColumn?: boolean | undefined;
	readonly 'data-testid'?: string | undefined;
}

// Below this width, the table scrolls.
const MIN_WIDTH_SPACING = 90;

export function DataTable({
	label,
	headings,
	children,
	hasActionsColumn = false,
	'data-testid': testId
}: DataTableProps): ReactElement {
	return (
		<Paper variant="outlined" sx={{ maxWidth: '100%' }}>
			<Box
				role="region"
				aria-label={label}
				tabIndex={0}
				data-testid={testId}
				sx={{ overflowX: 'auto', maxWidth: '100%', borderRadius: 'inherit' }}
			>
				<Table
					sx={(theme) => ({
						minWidth: theme.spacing(MIN_WIDTH_SPACING),
						'& .MuiTableCell-root': {
							boxSizing: 'border-box',
							height: 'auto',
							padding: theme.spacing(1.5, 2),
							verticalAlign: 'top',
							outline: 'none',
							backgroundColor: 'transparent',
							borderBottom: `1px solid ${theme.vars.palette.divider}`,
							color: theme.vars.palette.text.primary,
							...theme.typography.body3
						},
						...(hasActionsColumn
							? { '& .MuiTableCell-root:last-child': { whiteSpace: 'nowrap' } }
							: {}),
						'& .MuiTableCell-head': {
							backgroundColor: theme.vars.palette.background.default,
							color: theme.vars.palette.text.secondary,
							fontWeight: theme.typography.fontWeightBold
						},
						'& .MuiTableBody-root .MuiTableRow-root:last-child .MuiTableCell-root': {
							borderBottom: 'none'
						}
					})}
				>
					<TableHead>
						<TableRow>
							{headings.map((heading) => (
								<TableCell key={heading}>{heading}</TableCell>
							))}
						</TableRow>
					</TableHead>
					<TableBody>{children}</TableBody>
				</Table>
			</Box>
		</Paper>
	);
}

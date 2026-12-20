import { Box } from '@mui/material';
import { useEffect, useRef, type MouseEvent, type ReactElement, type ReactNode } from 'react';

import { SkipLink } from '@/ds/SkipLink/SkipLink';

// The page of an application: a skip link, a banner, the navigation beside the content on a wide
// screen and above it on a narrow one, and the main content, which takes the focus when `focusKey`
// changes, as a route change asks (WCAG 2.4.3). twake-mui's Layout holds a second main landmark
// (docs/twake-mui-gaps.md). To go upstream to twake-ui.
export interface AppShellProps {
	readonly skipLinkLabel: string;
	readonly onSkipLinkClick: (event: MouseEvent<HTMLAnchorElement>) => void;
	readonly skipLinkTestId?: string;
	readonly header: ReactNode;
	// Null for a page without sections.
	readonly navigation: ReactNode;
	readonly navigationLabel: string;
	// The route's path, whose change moves the focus to the content.
	readonly focusKey: string;
	readonly children: ReactNode;
}

const MAIN_ID = 'main-content';

export function AppShell({
	skipLinkLabel,
	onSkipLinkClick,
	skipLinkTestId,
	header,
	navigation,
	navigationLabel,
	focusKey,
	children
}: AppShellProps): ReactElement {
	const main = useRef<HTMLElement>(null);
	const firstKey = useRef(focusKey);
	useEffect(() => {
		// The page that opens keeps the focus where the browser put it.
		if (focusKey !== firstKey.current) main.current?.focus();
	}, [focusKey]);

	return (
		<Box sx={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
			<SkipLink
				href={`#${MAIN_ID}`}
				label={skipLinkLabel}
				onClick={onSkipLinkClick}
				data-testid={skipLinkTestId}
			/>
			<Box
				component="header"
				sx={(theme) => ({
					borderBottom: `1px solid ${theme.vars.palette.divider}`,
					padding: theme.spacing(1, 2)
				})}
			>
				{header}
			</Box>
			<Box sx={{ display: 'flex', flex: 1, flexDirection: { xs: 'column', md: 'row' } }}>
				{navigation === null ? null : (
					<Box
						component="nav"
						aria-label={navigationLabel}
						sx={(theme) => ({
							flex: '0 0 auto',
							width: { md: theme.spacing(30) },
							padding: theme.spacing(1)
						})}
					>
						{navigation}
					</Box>
				)}
				<Box
					component="main"
					id={MAIN_ID}
					ref={main}
					tabIndex={-1}
					sx={(theme) => ({ flex: 1, minWidth: 0, padding: theme.spacing(3), outline: 'none' })}
				>
					{children}
				</Box>
			</Box>
		</Box>
	);
}

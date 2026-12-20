import { GlobalStyles } from '@mui/material';
import type { ReactElement, ReactNode } from 'react';

import palette from '@linagora/twake-css/palette.json';
import { TwakeMuiThemeProvider } from '@linagora/twake-mui';

// twake-mui's primary color, #0a84ff, makes a contrast of 3.4 to 1 with the page behind it and of
// 3.7 to 1 with white, short of the 4.5 to 1 that WCAG 2.1 level AA asks of text (axe's
// color-contrast, read on 2026-12-20): its buttons and links fail. The next step of the same ramp,
// #006bd8, makes 4.7 to 1 and 5.1 to 1 (docs/twake-mui-gaps.md). To go upstream to twake-ui, which
// would change its palette.
const ACCESSIBLE_PRIMARY_STEP = '700';

// A person who asks their system for less motion gets none: no animation, no transition.
const REDUCED_MOTION = {
	'@media (prefers-reduced-motion: reduce)': {
		'*, *::before, *::after': {
			animationDuration: '0.01ms !important',
			animationIterationCount: '1 !important',
			transitionDuration: '0.01ms !important',
			scrollBehavior: 'auto !important'
		}
	}
};

export interface ThemeProviderProps {
	readonly children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps): ReactElement {
	return (
		<TwakeMuiThemeProvider
			palette={{
				Primary: { ...palette.Primary, 600: palette.Primary[ACCESSIBLE_PRIMARY_STEP] }
			}}
		>
			<GlobalStyles styles={REDUCED_MOTION} />
			{children}
		</TwakeMuiThemeProvider>
	);
}

import { alpha, GlobalStyles } from '@mui/material';
import type { ReactElement, ReactNode } from 'react';

import palette from '@linagora/twake-css/palette.json';
import { TwakeMuiThemeProvider } from '@linagora/twake-mui';

// twake-mui's primary color, #0a84ff, makes a contrast of 3.4 to 1 with the page behind it and of
// 3.7 to 1 with white, short of the 4.5 to 1 that WCAG 2.1 level AA asks of text (axe's
// color-contrast, read on 2026-12-20): its buttons and links fail. The next step of the same ramp,
// #006bd8, makes 4.7 to 1 and 5.1 to 1 (docs/twake-mui-gaps.md). To go upstream to twake-ui, which
// would change its palette.
const ACCESSIBLE_PRIMARY_STEP = '700';

// The same goes for its error color, #ff3347, which makes 3.3 to 1 with the page and 3.6 to 1 with
// white: the label and the message of a field with a problem fail. The ramp's step 700, #d32c3c,
// makes 4.6 to 1 and 5.0 to 1.
const ACCESSIBLE_ERROR_STEP = '700';

// twake-mui's secondary text, the ink of the page's text at 64 % of its opacity, makes a contrast
// of 3.5 to 1 with the page's background and 3.6 to 1 with white (axe's color-contrast, read on
// 2026-12-20): the column headings of a table and every secondary line fail. At 76 % it makes 4.8
// to 1 and 5.0 to 1 (docs/twake-mui-gaps.md). To go upstream to twake-ui, which would change its
// palette.
const ACCESSIBLE_SECONDARY_TEXT_OPACITY = 0.76;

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
				Primary: { ...palette.Primary, 600: palette.Primary[ACCESSIBLE_PRIMARY_STEP] },
				Error: { ...palette.Error, 600: palette.Error[ACCESSIBLE_ERROR_STEP] }
			}}
			themeOptions={{
				colorSchemes: {
					light: {
						palette: {
							text: { secondary: alpha(palette.Grey[900], ACCESSIBLE_SECONDARY_TEXT_OPACITY) }
						}
					},
					// twake-mui's theme types ask for its high-contrast scheme, which needs no change.
					contrast: {}
				}
			}}
		>
			<GlobalStyles styles={REDUCED_MOTION} />
			{children}
		</TwakeMuiThemeProvider>
	);
}

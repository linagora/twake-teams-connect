import { useMediaQuery, useTheme } from '@linagora/twake-mui';

// Whether the screen is a phone's: a dialog goes full screen there, and its buttons, side by side,
// would each wrap their words in two lines.
export function useIsNarrow(): boolean {
	const theme = useTheme();
	return useMediaQuery(theme.breakpoints.down('sm'));
}

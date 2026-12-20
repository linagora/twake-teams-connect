import { Chip } from '@mui/material';
import type { ReactElement } from 'react';

import palette from '@linagora/twake-css/palette.json';

// A small label that says a state in words and backs it up with a color. twake-mui's colored chips
// write their text in the color of their border, which makes 2.1 to 1 with the page for a success
// and for a warning (axe's color-contrast, read on 2026-12-20): here the text takes a dark
// step of the same ramp, on a pale step of it, which make 5.5 to 1 or more
// (docs/twake-mui-gaps.md). To go upstream to twake-ui.
export type StatusTone = 'neutral' | 'success' | 'warning' | 'error';

interface ToneColors {
	readonly color: string;
	readonly background: string;
	readonly border: string;
}

const TONES: Readonly<Record<StatusTone, ToneColors>> = {
	neutral: { color: palette.Grey[900], background: palette.Grey[200], border: palette.Grey[300] },
	success: {
		color: palette.Success[800],
		background: palette.Success[100],
		border: palette.Success[300]
	},
	warning: {
		color: palette.Warning[900],
		background: palette.Warning[100],
		border: palette.Warning[400]
	},
	error: { color: palette.Error[800], background: palette.Error[100], border: palette.Error[300] }
};

export interface StatusChipProps {
	readonly label: string;
	readonly tone: StatusTone;
	readonly className?: string | undefined;
	readonly 'data-testid'?: string | undefined;
}

export function StatusChip({
	label,
	tone,
	className,
	'data-testid': testId
}: StatusChipProps): ReactElement {
	const { color, background, border } = TONES[tone];
	return (
		<Chip
			size="small"
			variant="outlined"
			label={label}
			className={className}
			data-testid={testId}
			sx={{ color, backgroundColor: background, borderColor: border }}
		/>
	);
}

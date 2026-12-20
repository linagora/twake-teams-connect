import { Link } from '@mui/material';
import type { MouseEvent, ReactElement } from 'react';

// twake-mui has no link that skips the navigation and goes to the content (WCAG 2.4.1, RGAA 12.7).
// It stays out of sight until the keyboard reaches it. To go upstream to twake-ui.
export interface SkipLinkProps {
	readonly href: string;
	readonly label: string;
	readonly onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
	readonly 'data-testid'?: string | undefined;
}

export function SkipLink({
	href,
	label,
	onClick,
	'data-testid': testId
}: SkipLinkProps): ReactElement {
	return (
		<Link
			href={href}
			onClick={onClick}
			data-testid={testId}
			sx={(theme) => ({
				position: 'absolute',
				left: theme.spacing(1),
				top: theme.spacing(-8),
				zIndex: theme.zIndex.tooltip,
				padding: theme.spacing(1, 2),
				borderRadius: 1,
				backgroundColor: theme.vars.palette.background.paper,
				'&:focus-visible': { top: theme.spacing(1) }
			})}
		>
			{label}
		</Link>
	);
}

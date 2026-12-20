import { ListItemButton, ListItemIcon, ListItemText } from '@mui/material';
import type { MouseEvent, ReactElement, ReactNode } from 'react';

// A link of the navigation, as a list item: a real link, which the current page marks with
// aria-current. twake-mui's NavLink is a div with a button role, which assistive technology does
// not announce as a link (docs/twake-mui-gaps.md). The address and the click come from the caller,
// whose router knows them. To go upstream to twake-ui.
export interface NavigationLinkProps {
	readonly href: string;
	readonly label: string;
	readonly icon: ReactNode;
	readonly selected: boolean;
	readonly onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
	readonly 'data-testid'?: string;
}

export function NavigationLink({
	href,
	label,
	icon,
	selected,
	onClick,
	'data-testid': testId
}: NavigationLinkProps): ReactElement {
	return (
		<ListItemButton
			component="a"
			href={href}
			onClick={onClick}
			selected={selected}
			aria-current={selected ? 'page' : undefined}
			data-testid={testId}
		>
			<ListItemIcon>{icon}</ListItemIcon>
			<ListItemText primary={label} />
		</ListItemButton>
	);
}

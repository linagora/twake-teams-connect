import type { MouseEvent, ReactElement } from 'react';

import { Button, Container, Typography } from '@linagora/twake-mui';

import type { InputKind, ViewName } from '@/application/analytics/events';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';

export interface NoticeScreenProps {
	readonly view: ViewName;
	readonly windowTitle: string;
	readonly title: string;
	readonly message: string;
	readonly actionLabel: string;
	readonly onAction: (input: InputKind) => void;
	// What the journeys read: the heading's and the button's `data-testid`.
	readonly titleTestId: string;
	readonly actionTestId: string;
}

// A page that tells a person why they cannot go on, and offers the one thing that may help.
export function NoticeScreen({
	view,
	windowTitle,
	title,
	message,
	actionLabel,
	onAction,
	titleTestId,
	actionTestId
}: NoticeScreenProps): ReactElement {
	useDocumentTitle(windowTitle);
	usePageView(view);
	const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
		onAction(readInputKind(event));
	};
	return (
		<Container component="main" className="u-pv-3">
			<Typography component="h1" variant="h4" data-testid={titleTestId}>
				{title}
			</Typography>
			<Typography role="alert">{message}</Typography>
			<Button
				variant="contained"
				className="u-mt-1"
				data-testid={actionTestId}
				onClick={handleClick}
			>
				{actionLabel}
			</Button>
		</Container>
	);
}

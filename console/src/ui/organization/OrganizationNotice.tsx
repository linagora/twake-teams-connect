import type { MouseEvent, ReactElement } from 'react';
import { Link } from 'react-router';

import { Button, Typography } from '@linagora/twake-mui';

import type { InputKind, ViewName } from '@/application/analytics/events';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';

export interface OrganizationNoticeProps {
	readonly view: ViewName;
	readonly windowTitle: string;
	readonly title: string;
	readonly message: string;
	// What the journeys read: the heading's `data-testid`.
	readonly titleTestId: string;
	// The one thing that may help, when something may: a button that tries again.
	readonly retry?: {
		readonly label: string;
		readonly testId: string;
		readonly onRetry: (input: InputKind) => void;
	};
}

// What an organization's screens say when the organization cannot be shown, inside the console's
// layout: why not, and the way back to the console's first page.
export function OrganizationNotice({
	view,
	windowTitle,
	title,
	message,
	titleTestId,
	retry
}: OrganizationNoticeProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	useDocumentTitle(windowTitle);
	usePageView(view);
	const handleRetry = (event: MouseEvent<HTMLButtonElement>): void => {
		retry?.onRetry(readInputKind(event));
	};
	const handleBackClick = (event: MouseEvent<HTMLAnchorElement>): void => {
		analytics.track({ name: 'home_opened', input: readInputKind(event) });
	};
	return (
		<>
			<Typography component="h1" variant="h4" data-testid={titleTestId}>
				{title}
			</Typography>
			<Typography role="alert" className="u-mt-half">
				{message}
			</Typography>
			<div className="u-mt-1-half u-flex u-flex-wrap">
				{retry === undefined ? null : (
					<Button
						variant="contained"
						className="u-mr-1"
						data-testid={retry.testId}
						onClick={handleRetry}
					>
						{retry.label}
					</Button>
				)}
				<Button
					component={Link}
					to="/"
					onClick={handleBackClick}
					variant={retry === undefined ? 'contained' : 'outlined'}
					data-testid="organization-back"
				>
					{t('organization.back')}
				</Button>
			</div>
		</>
	);
}

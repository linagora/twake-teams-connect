import { useMemo, type MouseEvent, type ReactElement } from 'react';
import { useSearchParams } from 'react-router';

import { Icon, Refresh } from '@linagora/twake-icons';
import { Button, CircularProgress, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';
import { useTrace } from '@/ui/sections/trace/queries';
import { getOrganizationFilter, makeOrganizationParams } from '@/ui/sections/trace/search';
import { TraceError } from '@/ui/sections/trace/TraceError';
import { TraceFilter } from '@/ui/sections/trace/TraceFilter';
import { TraceRecords } from '@/ui/sections/trace/TraceRecords';
import { useFirstNewRecordFocus } from '@/ui/sections/trace/use-first-new-record-focus';

// The trace of the platform's changes, newest first, for every organization or the one the address
// names, a page at a time.
export function TraceScreen(): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const [params, setParams] = useSearchParams();
	const { organizationId, refused } = getOrganizationFilter(params);
	const query = useTrace(organizationId);
	const records = useMemo(
		() => query.data?.pages.flatMap((page) => page.records) ?? [],
		[query.data]
	);
	const focus = useFirstNewRecordFocus(records);
	useDocumentTitle(t('trace.page'));
	usePageView('trace');

	const refresh = (input: InputKind): void => {
		analytics.track({ name: 'trace_refreshed', input });
		void query.refetch();
	};
	const handleRefresh = (event: MouseEvent<HTMLButtonElement>): void => {
		refresh(readInputKind(event));
	};
	const handleApply = (id: string, input: InputKind): void => {
		analytics.track({ name: 'trace_filter_applied', input });
		setParams(makeOrganizationParams(id));
	};
	const handleClear = (input: InputKind): void => {
		analytics.track({ name: 'trace_filter_cleared', input });
		setParams(makeOrganizationParams(null));
	};
	const askOlder = async (input: InputKind): Promise<void> => {
		analytics.track({ name: 'trace_older_requested', input });
		focus.focusFirstRecordAfter(records.length);
		const result = await query.fetchNextPage();
		if (result.isError) {
			focus.cancelFocus();
			analytics.track({ name: 'trace_older_failed', code: 'platform' });
		} else {
			analytics.track({ name: 'trace_older_succeeded' });
		}
	};
	const handleAskOlder = (input: InputKind): void => {
		void askOlder(input);
	};

	return (
		<>
			<div className="u-flex u-flex-items-center u-flex-justify-between u-flex-wrap u-mb-1">
				<Typography component="h1" variant="h4" data-testid="trace-title">
					{t('trace.title')}
				</Typography>
				<Button
					variant="outlined"
					startIcon={<Icon icon={Refresh} aria-hidden="true" />}
					data-testid="trace-refresh"
					onClick={handleRefresh}
				>
					{t('trace.refresh')}
				</Button>
			</div>
			<Typography className="u-mb-1">{t('trace.intro')}</Typography>
			<TraceFilter
				key={`${organizationId ?? ''}|${refused ?? ''}`}
				organizationId={organizationId}
				refused={refused}
				onApply={handleApply}
				onClear={handleClear}
			/>
			{query.isError && !query.isFetchNextPageError ? <TraceError onRetry={refresh} /> : null}
			{query.data === undefined ? (
				query.isError ? null : (
					<div className="u-flex u-flex-items-center" role="status" data-testid="trace-loading">
						<CircularProgress size={20} className="u-mr-1" />
						<Typography>{t('trace.loading')}</Typography>
					</div>
				)
			) : (
				<TraceRecords
					records={records}
					organizationId={organizationId}
					older={{
						isAvailable: query.hasNextPage,
						isLoading: query.isFetchingNextPage,
						hasFailed: query.isFetchNextPageError
					}}
					onAskOlder={handleAskOlder}
					registerRow={focus.registerRow}
				/>
			)}
		</>
	);
}

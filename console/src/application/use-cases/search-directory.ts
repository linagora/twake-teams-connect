import type { AnalyticsEvent, InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import { ConsoleApiError, type ConsoleApi } from '@/application/ports/console-api';
import type { DirectoryPage } from '@/domain/allowlist';

export interface SearchDirectoryDeps {
	readonly api: ConsoleApi;
	readonly analytics: Analytics;
}

// What started a search: the way the person asked for it, or the pause in their typing.
export type SearchTrigger = InputKind | 'typing';

export interface SearchDirectoryInput {
	readonly organizationId: string;
	readonly text: string;
	// From 1: the pages after the first are asked for to see more of the same search.
	readonly page: number;
	readonly input: SearchTrigger;
}

function computeSearchEvent(page: number, input: SearchTrigger): AnalyticsEvent {
	if (input === 'typing') return { name: 'allowlist_person_search_started' };
	return page === 1
		? { name: 'allowlist_person_search_submitted', input }
		: { name: 'allowlist_person_more_requested', input };
}

// Searches the organization's directory a page at a time, which the allowlist's people are picked
// from, and reports the search: never what was searched for. A directory that does not answer fails
// the call as `isUnavailable`, which the screen words.
export async function searchDirectory(
	{ api, analytics }: SearchDirectoryDeps,
	{ organizationId, text, page, input }: SearchDirectoryInput
): Promise<DirectoryPage> {
	analytics.track(computeSearchEvent(page, input));
	try {
		return await api.searchDirectory(organizationId, text.trim(), page);
	} catch (error: unknown) {
		const isDirectory = error instanceof ConsoleApiError && error.isUnavailable();
		analytics.track({
			name: 'allowlist_person_search_failed',
			code: isDirectory ? 'directory' : 'platform'
		});
		throw error;
	}
}

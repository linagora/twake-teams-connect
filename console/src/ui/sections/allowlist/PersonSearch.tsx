import {
	useRef,
	useState,
	type ChangeEvent,
	type FormEvent,
	type MouseEvent,
	type ReactElement,
	type Ref
} from 'react';

import { Alert, Button, CircularProgress, List, TextField, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import { ConsoleApiError } from '@/application/ports/console-api';
import type { SearchTrigger } from '@/application/use-cases/search-directory';
import {
	isSearchable,
	MAX_SEARCH_LENGTH,
	type DirectoryPage,
	type DirectoryPerson
} from '@/domain/allowlist';
import { DetailRow } from '@/ds/DetailRow/DetailRow';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useTypingPause } from '@/ui/hooks/use-typing-pause';
import { useMessages } from '@/ui/i18n/use-messages';
import { useNumberFormat } from '@/ui/i18n/use-number-format';
import { useDirectorySearch } from '@/ui/sections/allowlist/queries';

export interface PersonSearchProps {
	readonly organizationId: string;
	// Where the person's search is typed, which the dialog takes the focus to as it opens.
	readonly inputRef: Ref<HTMLInputElement>;
	readonly onPick: (person: DirectoryPerson, input: InputKind) => void;
}

interface PersonResultProps {
	readonly person: DirectoryPerson;
	readonly onPick: (person: DirectoryPerson, input: InputKind) => void;
}

function PersonResult({ person, onPick }: PersonResultProps): ReactElement {
	const { t } = useMessages();
	const handlePick = (event: MouseEvent<HTMLButtonElement>): void => {
		onPick(person, readInputKind(event));
	};
	return (
		<DetailRow
			title={person.displayName}
			details={person.mail ?? ''}
			aside={
				<>
					{person.status === 'disabled' ? (
						<StatusChip tone="warning" label={t('allowlist.person.disabled')} />
					) : null}
					{person.onAllowlist ? (
						<StatusChip
							tone="neutral"
							label={t('allowlist.search.already')}
							data-testid={`search-result-${person.matrixUserId}-already`}
						/>
					) : (
						<Button
							size="small"
							variant="outlined"
							aria-label={t('allowlist.search.pickFor', { name: person.displayName })}
							data-testid={`search-result-${person.matrixUserId}-pick`}
							onClick={handlePick}
						>
							{t('allowlist.search.pick')}
						</Button>
					)}
				</>
			}
			data-testid={`search-result-${person.matrixUserId}`}
		/>
	);
}

// The search starts by itself once the typing has paused this long. Each search is a request to the
// directory, which reads the organization's users for each page it serves: it starts when the typing
// stops and not at each key.
const SEARCH_PAUSE_MS = 400;

// The search of the organization's directory that a person is picked from: by name or address, a
// page at a time, from the platform, which asks the directory for the search alone and never reads
// the directory whole. It starts by itself as the typing pauses, and at once on the Search button or
// the Enter key.
export function PersonSearch({
	organizationId,
	inputRef,
	onPick
}: PersonSearchProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const formatNumber = useNumberFormat();
	const search = useDirectorySearch();
	const pause = useTypingPause(SEARCH_PAUSE_MS);
	const [text, setText] = useState('');
	const [isTooShort, setIsTooShort] = useState(false);
	// What the search found so far: the people of its pages, and whether the directory has more.
	const [found, setFound] = useState<DirectoryPage | null>(null);
	// How the person asked, which the click on a button tells before the form submits.
	const submitInput = useRef<InputKind>('keyboard');
	// What the shown results are for, so that more of them are asked for the same search.
	const searched = useRef('');

	// What is shown is what the last search found: the mutation gives its state, and the callbacks of
	// `mutate`, to the last call alone, so that an answer that comes after another search started is
	// dropped.
	const requestPage = (page: number, input: SearchTrigger): void => {
		search.mutate(
			{ organizationId, text: searched.current, page, input },
			{
				onSuccess: (answer) => {
					setFound((previous) => ({
						people: page === 1 ? answer.people : [...(previous?.people ?? []), ...answer.people],
						page: answer.page,
						hasNextPage: answer.hasNextPage
					}));
				},
				// A search that failed found nothing, so the text typed again is searched again. The pages
				// after the first keep the text, which asks for them again.
				onError: () => {
					if (page === 1) searched.current = '';
				}
			}
		);
	};
	const startSearch = (query: string, input: SearchTrigger): void => {
		searched.current = query.trim();
		setFound(null);
		requestPage(1, input);
	};
	// A text too short to search for is a search for nothing: the one that ran or waited is let go, and
	// what it found is no longer shown.
	const forgetSearch = (): void => {
		pause.cancel();
		search.reset();
		searched.current = '';
		setFound(null);
	};
	const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
		const typed = event.target.value;
		setText(typed);
		setIsTooShort(false);
		if (!isSearchable(typed)) {
			forgetSearch();
			return;
		}
		pause.restart(() => {
			// A text that differs from the last search's by its spaces alone has the same results.
			if (typed.trim() !== searched.current) startSearch(typed, 'typing');
		});
	};
	const handleSubmitClick = (event: MouseEvent<HTMLButtonElement>): void => {
		submitInput.current = readInputKind(event);
	};
	// The buttons stay enabled while the directory answers, since a person who asked with the keyboard
	// would lose the focus of a disabled one. What they ask meanwhile for the text whose answer is under
	// way is ignored, for that answer is what they wait for; what they ask for another text is the last
	// search, which the one under way gives way to.
	const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const input = submitInput.current;
		submitInput.current = 'keyboard';
		pause.cancel();
		if (!isSearchable(text)) {
			analytics.track({ name: 'allowlist_person_search_rejected', input });
			setIsTooShort(true);
			return;
		}
		if (search.isPending && searched.current === text.trim()) return;
		startSearch(text, input);
	};
	const handleMore = (event: MouseEvent<HTMLButtonElement>): void => {
		if (found !== null && !search.isPending) requestPage(found.page + 1, readInputKind(event));
	};

	const isDirectoryDown = search.error instanceof ConsoleApiError && search.error.isUnavailable();
	const describeStatus = (): string => {
		if (search.isPending) return t('allowlist.search.progress');
		if (found === null) return '';
		return found.people.length === 0
			? t('allowlist.search.none')
			: t('allowlist.search.results', { count: formatNumber(found.people.length) });
	};
	const status = describeStatus();
	return (
		<>
			<Typography>{t('allowlist.search.intro')}</Typography>
			<form noValidate role="search" onSubmit={handleSubmit}>
				<div className="u-flex u-flex-items-start">
					<TextField
						label={t('allowlist.search.label')}
						value={text}
						onChange={handleChange}
						error={isTooShort}
						helperText={
							<span data-testid={isTooShort ? 'search-error' : undefined}>
								{isTooShort ? t('allowlist.search.problem') : t('allowlist.search.hint')}
							</span>
						}
						inputRef={inputRef}
						fullWidth
						margin="normal"
						slotProps={{
							htmlInput: {
								'data-testid': 'search-input',
								spellCheck: false,
								autoComplete: 'off',
								maxLength: MAX_SEARCH_LENGTH
							}
						}}
					/>
					<Button
						type="submit"
						variant="contained"
						className="u-ml-1 u-mt-1"
						data-testid="search-submit"
						onClick={handleSubmitClick}
					>
						{t('allowlist.search.submit')}
					</Button>
				</div>
			</form>
			<div role="status" className="u-mt-half" data-testid="search-status">
				{search.isPending ? (
					<div className="u-flex u-flex-items-center">
						<CircularProgress size={20} className="u-mr-1" aria-hidden="true" />
						<Typography>{status}</Typography>
					</div>
				) : (
					<Typography variant="body2" color="text.secondary">
						{status}
					</Typography>
				)}
			</div>
			{search.isError ? (
				<Alert severity="error" className="u-mt-1" data-testid="search-failure">
					{isDirectoryDown
						? t('allowlist.search.directoryUnavailable')
						: t('allowlist.platformMessage')}
				</Alert>
			) : null}
			{found === null || found.people.length === 0 ? null : (
				<>
					<List
						disablePadding
						aria-label={t('allowlist.search.title')}
						data-testid="search-results"
					>
						{found.people.map((person) => (
							<PersonResult key={person.matrixUserId} person={person} onPick={onPick} />
						))}
					</List>
					{found.hasNextPage ? (
						<Button
							variant="outlined"
							className="u-mt-1"
							data-testid="search-more"
							onClick={handleMore}
						>
							{t('allowlist.search.more')}
						</Button>
					) : null}
				</>
			)}
		</>
	);
}

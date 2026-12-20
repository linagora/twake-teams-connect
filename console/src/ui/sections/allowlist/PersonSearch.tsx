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
import { isSearchable, type DirectoryPage, type DirectoryPerson } from '@/domain/allowlist';
import { DetailRow } from '@/ds/DetailRow/DetailRow';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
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

// The search of the organization's directory that a person is picked from: by name or address, a
// page at a time, from the platform, which asks the directory for the search alone and never reads
// the directory whole.
export function PersonSearch({
	organizationId,
	inputRef,
	onPick
}: PersonSearchProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const formatNumber = useNumberFormat();
	const search = useDirectorySearch();
	const [text, setText] = useState('');
	const [isTooShort, setIsTooShort] = useState(false);
	// What the search found so far: the people of its pages, and whether the directory has more.
	const [found, setFound] = useState<DirectoryPage | null>(null);
	// How the person asked, which the click on a button tells before the form submits.
	const submitInput = useRef<InputKind>('keyboard');
	// What the shown results are for, so that more of them are asked for the same search.
	const searched = useRef('');

	const requestPage = (page: number, input: InputKind): void => {
		search.mutate(
			{ organizationId, text: searched.current, page, input },
			{
				onSuccess: (answer) => {
					setFound((previous) => ({
						people: page === 1 ? answer.people : [...(previous?.people ?? []), ...answer.people],
						page: answer.page,
						hasNextPage: answer.hasNextPage
					}));
				}
			}
		);
	};
	const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
		setText(event.target.value);
		setIsTooShort(false);
	};
	const handleSubmitClick = (event: MouseEvent<HTMLButtonElement>): void => {
		submitInput.current = readInputKind(event);
	};
	// The buttons stay enabled while the directory answers, since a person who asked with the keyboard
	// would lose the focus of a disabled one: what they ask meanwhile is ignored, for the answer under
	// way is what they wait for.
	const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		if (search.isPending) return;
		if (!isSearchable(text)) {
			analytics.track({ name: 'allowlist_person_search_rejected', input: submitInput.current });
			setIsTooShort(true);
			return;
		}
		searched.current = text.trim();
		setFound(null);
		requestPage(1, submitInput.current);
		submitInput.current = 'keyboard';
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
							htmlInput: { 'data-testid': 'search-input', spellCheck: false, autoComplete: 'off' }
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

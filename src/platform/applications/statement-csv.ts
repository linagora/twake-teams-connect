import { z } from 'zod';

import { CATALOGUES, type StatementTexts } from '../../i18n/catalogue.js';
import { DEFAULT_LANGUAGE, LANGUAGES, type Language } from '../../i18n/languages.js';
import type { MonthStatementsData } from '../console/statement-reads.js';
import type { StatementView } from './statement-answers.js';

// A statement as the file Twake Pro and the Twake dashboard hand to a person, who opens it in a
// spreadsheet: its name, and its text.
export interface StatementFile {
	readonly name: string;
	readonly content: string;
}

// The byte order mark is what tells a spreadsheet the file is UTF-8, so that the accents of a name
// and of the French texts stay what they are. The semicolon is the separator that the spreadsheets
// of French offices open at once, where a comma is their decimal mark.
const BYTE_ORDER_MARK = '\uFEFF';
const SEPARATOR = ';';
const LINE_BREAK = '\r\n';

// A cell that starts with one of these is read as a formula by a spreadsheet, the full-width forms
// included. A name is the directory's, which a person of the organization writes, so that none is
// trusted: it is written as text, with a quote before it, as OWASP's guide on CSV injection says.
// A Matrix account is too, since each starts with an `@`, which Excel reads as the start of a
// function.
const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/;
const NEEDS_QUOTES = /[;"\r\n]/;

const querySchema = z.strictObject({ language: z.enum(LANGUAGES).default(DEFAULT_LANGUAGE) });

// The language a file is asked in, French when none is, and none when the query holds anything else
// than one of the seven.
export function parseStatementLanguage(query: unknown): Language | null {
	const parsed = querySchema.safeParse(query);
	return parsed.success ? parsed.data.language : null;
}

// What a row is made of: a text written as text, quoted where the file needs it, or a number. Only
// the two functions below make one, so that no text reaches a row as it is.
type Cell = string & { readonly isCell: true };

function makeTextCell(text: string): Cell {
	const safe = FORMULA_START.test(text) ? `'${text}` : text;
	// SAFETY: the text is written as text, quoted where the file needs it.
	return (NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe) as Cell;
}

function makeNumberCell(count: number): Cell {
	// SAFETY: digits alone.
	return String(count) as Cell;
}

function makeRow(cells: readonly Cell[]): string {
	return cells.join(SEPARATOR);
}

function makeFileContent(rows: readonly string[]): string {
	return BYTE_ORDER_MARK + rows.map((row) => `${row}${LINE_BREAK}`).join('');
}

function makeLabelledRow(label: string, value: Cell): string {
	return makeRow([makeTextCell(label), value]);
}

// What a file name may hold of a domain or of an identifier: letters, digits, dots and hyphens of
// plain ASCII, so that the header that names the file needs no encoding and no quote. A name is
// no longer than this: the month comes after it.
const MAX_NAME_LENGTH = 60;

function makeNamePart(text: string): string {
	return text
		.replace(/[^A-Za-z0-9.-]+/g, '-')
		.replace(/\.{2,}/g, '.')
		.replace(/^[-.]+/, '')
		.slice(0, MAX_NAME_LENGTH)
		.replace(/[-.]+$/, '');
}

function makeOrganizationFileName(statement: StatementView): string {
	const { id, domain } = statement.organization;
	const part = makeNamePart(domain ?? '') || makeNamePart(id) || 'organization';
	return `statement-${part}-${statement.month}.csv`;
}

function makePreviousMonthRow(texts: StatementTexts, previousMonth: string | null): string {
	return makeLabelledRow(texts.previousMonth, makeTextCell(previousMonth ?? texts.noPreviousMonth));
}

// The statement of an organization for a month: what it holds, then who was billed, then who was
// billed the month before and no longer is. The change since the month before is told in numbers
// and in people, once there is a month before.
export function makeOrganizationStatementFile(
	statement: StatementView,
	language: Language
): StatementFile {
	const texts = CATALOGUES[language].statements;
	const { previous } = statement;
	const rows: string[] = [
		makeLabelledRow(texts.month, makeTextCell(statement.month)),
		makeLabelledRow(texts.organizationId, makeTextCell(statement.organization.id)),
		makeLabelledRow(texts.domain, makeTextCell(statement.organization.domain ?? '')),
		makeLabelledRow(texts.billedInternalUsers, makeNumberCell(statement.billedInternalUsers)),
		makePreviousMonthRow(texts, previous?.month ?? null)
	];
	if (previous !== null) {
		rows.push(
			makeLabelledRow(
				texts.previousBilledInternalUsers,
				makeNumberCell(previous.billedInternalUsers)
			),
			makeLabelledRow(
				texts.joined,
				makeNumberCell(statement.people.filter(({ hasJoined }) => hasJoined).length)
			),
			makeLabelledRow(texts.left, makeNumberCell(statement.left.length))
		);
	}
	if (!statement.isOver) rows.push(makeTextCell(texts.notOver));
	if (statement.directory !== 'available') rows.push(makeTextCell(texts.noNames));
	rows.push(
		'',
		makeRow([
			makeTextCell(texts.matrixAccount),
			makeTextCell(texts.name),
			makeTextCell(texts.hasJoined)
		]),
		...statement.people.map(({ matrixUserId, displayName, hasJoined }) =>
			makeRow([
				makeTextCell(matrixUserId),
				makeTextCell(displayName ?? ''),
				makeTextCell(hasJoined ? texts.yes : texts.no)
			])
		)
	);
	if (statement.left.length > 0) {
		rows.push(
			'',
			makeTextCell(texts.left),
			makeRow([makeTextCell(texts.matrixAccount), makeTextCell(texts.name)]),
			...statement.left.map(({ matrixUserId, displayName }) =>
				makeRow([makeTextCell(matrixUserId), makeTextCell(displayName ?? '')])
			)
		);
	}
	return { name: makeOrganizationFileName(statement), content: makeFileContent(rows) };
}

// Every organization's statement of a month, one line each, with the change since the month before.
export function makeMonthStatementsFile(
	statements: MonthStatementsData,
	language: Language
): StatementFile {
	const texts = CATALOGUES[language].statements;
	const rows: string[] = [
		makeLabelledRow(texts.month, makeTextCell(statements.month)),
		makePreviousMonthRow(texts, statements.previousMonth)
	];
	if (!statements.isOver) rows.push(makeTextCell(texts.notOver));
	if (statements.controlPlane === 'unavailable') rows.push(makeTextCell(texts.noDomains));
	rows.push(
		'',
		makeRow([
			makeTextCell(texts.organizationId),
			makeTextCell(texts.domain),
			makeTextCell(texts.billedInternalUsers),
			makeTextCell(texts.previousBilledInternalUsers),
			makeTextCell(texts.joined),
			makeTextCell(texts.left)
		]),
		...statements.organizations.map((organization) =>
			makeRow([
				makeTextCell(organization.id),
				makeTextCell(organization.domain ?? ''),
				makeNumberCell(organization.billedInternalUsers),
				makeNumberCell(organization.previousBilledInternalUsers),
				makeNumberCell(organization.joined),
				makeNumberCell(organization.left)
			])
		)
	);
	return { name: `statements-${statements.month}.csv`, content: makeFileContent(rows) };
}

import { execFile } from 'node:child_process';
import { openSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { ReadStream } from 'node:tty';

// What a contract run against Graph asks of the person at the keyboard: to open a page of Microsoft's
// and do what the sentence says there, and, where Microsoft's page never takes the browser back, to
// type what it said, since the run reads no page.

// What the person types, by its key, for a page that did not come back.
export interface PageAnswer {
	readonly key: string;
	readonly meaning: string;
}

export interface PageVisit {
	readonly url: string;
	// The address that the person signs in as.
	readonly account: string;
	// What the person does on the page, in a sentence.
	readonly instruction: string;
	// Whether the person accepts the page that asks for permissions, or declines it.
	readonly decision: 'accept' | 'decline';
	// The answers for a page that does not come back: none where it always does.
	readonly answers: readonly PageAnswer[];
}

export interface PageWatch {
	// The key that the person typed for a page that did not come back, if they typed one before `stop`.
	readonly typed: Promise<string>;
	// Stops listening to the keyboard: the page came back, or the wait ended.
	stop(): void;
}

export interface Person {
	open(visit: PageVisit): PageWatch;
}

// The lines that a person types, which the run listens to while a page is open.
export interface Keyboard {
	// Calls back with each line typed, until the function it returns is called.
	listen(onLine: (line: string) => void): () => void;
}

// The person's own terminal, which the run asks its questions in: not the standard input of a run
// that a tool started, which holds none. It stops at once where there is none. One reader serves the
// whole run, and a line typed while no page is open goes nowhere: a reader for each page would leave
// its last read behind, which takes the next line typed and keeps the process from ending.
export function openTerminal(): Keyboard {
	let input: ReadStream;
	try {
		input = new ReadStream(openSync('/dev/tty', 'r'));
	} catch (error: unknown) {
		throw new Error(
			'The run asks you what Microsoft’s pages say, and needs a terminal of your own: start it from one, not from a tool’s session',
			{ cause: error }
		);
	}
	let listener: ((line: string) => void) | null = null;
	createInterface({ input }).on('line', (line) => listener?.(line));
	// The terminal alone keeps no run alive: its pages and its calls do.
	input.unref();
	return {
		listen: (onLine) => {
			listener = onLine;
			return () => {
				listener = null;
			};
		}
	};
}

export interface TerminalPersonDeps {
	// A command that opens a page, its address added last; none, and the run prints the address.
	readonly browserCommand: readonly string[] | undefined;
	readonly write: (text: string) => void;
	readonly keyboard: Keyboard;
	// How many pages the run plans to open, which it says, with the last one.
	readonly plannedPages?: number;
}

export function makeTerminalPerson({
	browserCommand,
	write,
	keyboard,
	plannedPages
}: TerminalPersonDeps): Person {
	let opened = 0;
	return {
		open: (visit) => {
			opened += 1;
			const keys = visit.answers.map(({ key }) => key);
			write(
				[
					`Sign-in ${opened}${plannedPages === undefined ? '' : ` of ${plannedPages}`}: sign in as ${visit.account}.`,
					visit.instruction,
					...(opened === plannedPages
						? ['This is the last page that the run plans: it then goes on alone.']
						: []),
					...(visit.answers.length === 0
						? []
						: [
								'If Microsoft shows a page and does not take you back, type its letter, then Enter: ' +
									visit.answers.map(({ key, meaning }) => `${key} for ${meaning}`).join(', ') +
									'.'
							]),
					...(browserCommand === undefined ? [visit.url] : [])
				].join('\n') + '\n'
			);
			if (browserCommand !== undefined) openInBrowser(browserCommand, visit.url, write);
			let stop = (): void => undefined;
			const typed = new Promise<string>((resolve) => {
				if (visit.answers.length === 0) return;
				stop = keyboard.listen((line) => {
					const key = line.trim().toLowerCase();
					if (keys.includes(key)) resolve(key);
					else write(`Type one of ${keys.join(', ')}.\n`);
				});
			});
			return { typed, stop: () => stop() };
		}
	};
}

// Opening a browser is best effort, so nothing to return: without one, the person opens the address
// that the run printed. The browser gets no credential of the apps', which the run's environment holds.
function openInBrowser(
	command: readonly string[],
	url: string,
	write: (text: string) => void
): void {
	const [program = '', ...args] = command;
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !key.includes('MICROSOFT_CLIENT_'))
	);
	execFile(program, [...args, url], { env }, (error) => {
		if (error !== null) write(`No browser opened: ${url}\n`);
	});
}

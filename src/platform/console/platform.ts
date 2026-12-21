import { makeConsoleChanges, type ConsoleChanges, type ConsoleChangesDeps } from './changes.js';
import { makeConsoleReads, type ConsoleReads, type ConsoleReadsDeps } from './reads.js';

// What a console route may do with the platform: read it, and, with the caller's request in hand,
// change it as that caller. A route is given no more (console/README.md).
export interface ConsolePlatform {
	readonly reads: ConsoleReads;
	readonly changes: ConsoleChanges;
}

export type ConsolePlatformDeps = ConsoleReadsDeps & ConsoleChangesDeps;

export function makeConsolePlatform(deps: ConsolePlatformDeps): ConsolePlatform {
	return { reads: makeConsoleReads(deps), changes: makeConsoleChanges(deps) };
}

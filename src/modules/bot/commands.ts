import { COMMAND_NAMES, type CommandName } from '../../notices.js';

export interface Command {
	readonly name: CommandName;
	// The rest of the message after the command's name, trimmed.
	readonly argument: string;
}

export function parseCommand(text: string): Command | null {
	const trimmed = text.trim();
	const word = trimmed.split(/\s+/, 1)[0] ?? '';
	const name = word.toLowerCase();
	if (!isCommandName(name)) return null;
	return { name, argument: trimmed.slice(word.length).trim() };
}

function isCommandName(word: string): word is CommandName {
	return (COMMAND_NAMES as readonly string[]).includes(word);
}

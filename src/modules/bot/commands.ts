import { COMMAND_NAMES, type CommandName } from '../../notices.js';

export function findCommandName(text: string): CommandName | null {
	const word = text.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? '';
	return isCommandName(word) ? word : null;
}

function isCommandName(word: string): word is CommandName {
	return (COMMAND_NAMES as readonly string[]).includes(word);
}

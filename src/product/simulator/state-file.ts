import { readFile, rename, writeFile } from 'node:fs/promises';
import { deserialize, serialize } from 'node:v8';

import type { ChatsState, SimulatedChats } from './chats.js';
import type { GraphState, SimulatedGraph } from './graph.js';
import type { MicrosoftState, SimulatedMicrosoft } from './microsoft.js';

// Changes with the state's shape, so that a process never reads a file of another shape.
const STATE_VERSION = 10;

export interface SimulatorParts {
	readonly microsoft: SimulatedMicrosoft;
	readonly graph: SimulatedGraph;
	readonly chats: SimulatedChats;
}

interface SimulatorState {
	readonly version: typeof STATE_VERSION;
	readonly microsoft: MicrosoftState;
	readonly graph: GraphState;
	readonly chats: ChatsState;
}

// What Microsoft holds, written as the process stops, so that the next process plays the same
// accounts, tokens, subscriptions, chats and late notifications: a test may stop the bridge and
// start it again in the middle of an exchange. One serialization keeps what the parts share, such
// as an account and its tokens, a single object. The file is written beside the last one, then
// takes its place, so that a process killed while it writes leaves the last one whole.
export async function saveSimulatorState(path: string, parts: SimulatorParts): Promise<void> {
	const state: SimulatorState = {
		version: STATE_VERSION,
		microsoft: parts.microsoft.getState(),
		graph: parts.graph.getState(),
		chats: parts.chats.getState()
	};
	const written = `${path}.${String(process.pid)}`;
	await writeFile(written, serialize(state));
	await rename(written, path);
}

// The state the last process wrote, if there is one: a first start finds none.
export async function restoreSimulatorState(path: string, parts: SimulatorParts): Promise<void> {
	const bytes = await readFileIfAny(path);
	if (bytes === null) return;
	const state: unknown = deserialize(bytes);
	if (!isSimulatorState(state)) {
		throw new Error('The simulator state file holds no state of this version');
	}
	parts.microsoft.restoreState(state.microsoft);
	parts.graph.restoreState(state.graph);
	parts.chats.restoreState(state.chats);
}

async function readFileIfAny(path: string): Promise<Buffer | null> {
	try {
		return await readFile(path);
	} catch (error: unknown) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
		throw error;
	}
}

// The file is the simulator's own, from its last stop: its version tells its shape.
function isSimulatorState(value: unknown): value is SimulatorState {
	return (
		typeof value === 'object' &&
		value !== null &&
		'version' in value &&
		value.version === STATE_VERSION
	);
}

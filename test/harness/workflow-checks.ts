import { parse } from 'yaml';
import { z } from 'zod';

// Checks of the files that deliver the image: what a workflow runs, and what a job that may write
// packages runs beside its token. They read the files as text and as YAML, and never start a
// workflow: GitHub's runners are the only place where one runs.

const permissionsSchema = z.union([z.string(), z.record(z.string(), z.string())]);
const stepSchema = z.object({
	uses: z.string().optional(),
	run: z.string().optional(),
	with: z.record(z.string(), z.unknown()).optional()
});
const jobSchema = z.object({
	needs: z.union([z.string(), z.array(z.string())]).optional(),
	if: z.union([z.string(), z.boolean()]).optional(),
	permissions: permissionsSchema.optional(),
	uses: z.string().optional(),
	steps: z.array(stepSchema).optional()
});
const workflowSchema = z.object({
	permissions: permissionsSchema.optional(),
	jobs: z.record(z.string(), jobSchema)
});

export type Workflow = z.infer<typeof workflowSchema>;
export type Job = z.infer<typeof jobSchema>;
export type Step = z.infer<typeof stepSchema>;

export function readWorkflow(text: string): Workflow {
	return workflowSchema.parse(parse(text));
}

export function listRunScripts(workflow: Workflow): string[] {
	return Object.values(workflow.jobs).flatMap((job) =>
		(job.steps ?? []).flatMap((step) => (step.run === undefined ? [] : [step.run]))
	);
}

// A comment after the reference names its tag: a commit's hash alone tells a person nothing of the
// release it is, nor when it is time to read the next one.
const USES_LINE = /^\s*(?:-\s+)?uses:\s*(?<reference>\S+)(?<comment>\s+#\s*\S.*)?\s*$/u;
const COMMIT_REFERENCE = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/u;
const IMAGE_DIGEST_REFERENCE = /^docker:\/\/\S+@sha256:[0-9a-f]{64}$/u;

// A tag, which its owner moves, or a branch, runs whatever it points at on the day of a run.
export function findUnpinnedActions(workflowText: string): string[] {
	const findings: string[] = [];
	for (const line of workflowText.split('\n')) {
		const found = USES_LINE.exec(line)?.groups;
		const reference = found?.['reference'];
		if (found === undefined || reference === undefined || reference.startsWith('./')) continue;
		if (!COMMIT_REFERENCE.test(reference) && !IMAGE_DIGEST_REFERENCE.test(reference)) {
			findings.push(`${reference} is not pinned to a commit`);
		} else if (found['comment'] === undefined) {
			findings.push(`${reference} has no tag in a comment`);
		}
	}
	return findings;
}

const DOWNLOADER = /(?:^|[\s;&|(`])(?:curl|wget)\s/u;
// A probe of a local server writes nothing that runs.
const WRITES_NOWHERE = /\s(?:-o|-O|--output)\s*\/dev\/null\b/u;
const DOWNLOAD_RUN_AT_ONCE = /(?:curl|wget)[^|]*\||<\(\s*(?:curl|wget)/u;
const CHECKSUM_CHECK = /\b(?:sha256sum|shasum)\b.*(?:--check|\s-c\b)/u;
const SHA256_DIGEST = /\b[0-9a-f]{64}\b/gu;

// Each download is kept in a file, checked against a digest that the repository holds, and only
// then opened: a digest that came from the server of the file proves nothing, and a pipe into tar or
// a shell runs the bytes before anything is checked.
export function findUncheckedDownloads(script: string): string[] {
	const lines = joinContinuedLines(script);
	const findings: string[] = [];
	let downloads = 0;
	for (const line of lines) {
		if (!DOWNLOADER.test(line) || WRITES_NOWHERE.test(line)) continue;
		downloads += 1;
		if (DOWNLOAD_RUN_AT_ONCE.test(line)) {
			findings.push(`${line.slice(0, 60)}: the download is used before its checksum is checked`);
		}
	}
	const checks = lines.filter((line) => CHECKSUM_CHECK.test(line)).length;
	const digests = new Set(script.match(SHA256_DIGEST) ?? []).size;
	if (downloads > checks || downloads > digests) {
		findings.push(
			`${downloads} downloads, ${checks} checksum checks, ${digests} digests kept in the file`
		);
	}
	return findings;
}

// The programs that a job holding the right to write packages may start: the ones that hand over
// what another job built, log in and push. Each comes with the runner, so that no code is fetched
// or taken from the repository beside the token.
const PUBLISHING_ACTIONS: readonly string[] = [
	'actions/download-artifact',
	'docker/login-action',
	'docker/setup-buildx-action'
];
const PUBLISHING_COMMANDS: readonly (readonly string[])[] = [
	['docker', 'load'],
	['docker', 'push'],
	['docker', 'buildx', 'imagetools'],
	['helm', 'registry', 'login'],
	['helm', 'push'],
	['zstd']
];
// Words that start no program of their own, or one that fetches and runs nothing.
const HARMLESS_WORDS: ReadonlySet<string> = new Set([
	'echo',
	'exit',
	'sleep',
	'seq',
	'set',
	'test',
	'[',
	'true',
	'false',
	'fi',
	'done'
]);
const CLAUSE_WORDS: ReadonlySet<string> = new Set([
	'if',
	'then',
	'else',
	'elif',
	'do',
	'while',
	'until',
	'!'
]);
const ASSIGNMENT = /^[A-Za-z_]\w*=/u;

export function findPublishersDoingMore(workflow: Workflow): string[] {
	const findings: string[] = [];
	for (const [name, job] of Object.entries(workflow.jobs)) {
		if (!mayWritePackages(job.permissions ?? workflow.permissions)) continue;
		if (job.uses !== undefined) findings.push(`${name} calls the workflow ${job.uses}`);
		for (const step of job.steps ?? []) {
			const action = step.uses?.split('@')[0];
			if (action !== undefined && !PUBLISHING_ACTIONS.includes(action)) {
				findings.push(`${name} runs the action ${action}`);
			}
			for (const command of listCommands(step.run ?? '')) {
				if (!isPublishingCommand(command)) {
					findings.push(`${name} runs ${command.slice(0, 3).join(' ')}`);
				}
			}
		}
	}
	return findings;
}

// Permissions that nothing declares are the repository's default, which a settings page may have
// raised to write.
function mayWritePackages(permissions: Workflow['permissions']): boolean {
	if (permissions === undefined) return true;
	if (typeof permissions === 'string') return permissions === 'write-all';
	return permissions['packages'] === 'write';
}

function isPublishingCommand(words: readonly string[]): boolean {
	const [first] = words;
	if (first === undefined || HARMLESS_WORDS.has(first)) return true;
	return PUBLISHING_COMMANDS.some((allowed) =>
		allowed.every((word, index) => words[index] === word)
	);
}

// The simple commands of a script, each as its words: the ones after a separator, and the ones
// inside a substitution. Quotes are not read, so that a text with a semicolon in it shows up.
function listCommands(script: string): string[][] {
	const commands: string[][] = [];
	const text = joinContinuedLines(script)
		.join('\n')
		.replace(/\$\(|`/gu, '\n');
	for (const segment of text.split(/\n|;|&&|\|\||\|/u)) {
		const words = segment.trim().split(/\s+/u).filter(Boolean);
		while (words[0] !== undefined && (ASSIGNMENT.test(words[0]) || CLAUSE_WORDS.has(words[0]))) {
			words.shift();
		}
		if (words.length > 0 && words[0] !== 'for') commands.push(words);
	}
	return commands;
}

// A command that goes on in the next line, after a backslash or an operator that cannot end it,
// and without the comments.
function joinContinuedLines(script: string): string[] {
	const lines: string[] = [];
	let pending = '';
	for (const raw of script.split('\n')) {
		const line = raw.trim();
		if (pending === '' && line.startsWith('#')) continue;
		const joined = pending + line;
		if (/(?:\\|\||&&)$/u.test(joined)) {
			pending = `${joined.replace(/\\$/u, '')} `;
			continue;
		}
		pending = '';
		lines.push(joined);
	}
	if (pending !== '') lines.push(pending.trim());
	return lines;
}

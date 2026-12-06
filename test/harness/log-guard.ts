import { randomUUID } from 'node:crypto';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;

export interface CapturedOutput {
	readonly stdout: readonly string[];
	readonly stderr: readonly string[];
}

// Logs carry ids only: a test registers the canaries it hides in bodies and secrets, and any
// captured line holding one, or an email address, is a violation.
export class LogGuard {
	readonly #canaries: string[] = [];

	makeCanary(): string {
		return this.addCanary(`canary${randomUUID().replaceAll('-', '')}`);
	}

	get canaries(): readonly string[] {
		return this.#canaries;
	}

	// A secret the bridge made, such as a token or a state, that a test came to see.
	addCanary(secret: string): string {
		if (secret.length < 16)
			throw new Error('A canary shorter than 16 characters matches by chance');
		this.#canaries.push(secret);
		return secret;
	}

	findViolations(output: CapturedOutput): string[] {
		const violations: string[] = [];
		for (const line of [...output.stdout, ...output.stderr]) {
			if (this.#canaries.some((canary) => line.includes(canary))) {
				violations.push(`a canary in: ${line}`);
			}
			if (EMAIL.test(line)) violations.push(`an email address in: ${line}`);
		}
		for (const line of output.stdout) {
			if (parseJsonObject(line) === null) violations.push(`not a JSON log line: ${line}`);
		}
		return violations;
	}
}

// A log line of the bridge, as pino wrote it.
export type LogLine = Readonly<Record<string, unknown>>;

export function parseLogLines(output: CapturedOutput): LogLine[] {
	return output.stdout.flatMap((line) => {
		const parsed = parseJsonObject(line);
		return parsed === null ? [] : [parsed];
	});
}

function parseJsonObject(line: string): LogLine | null {
	try {
		const value: unknown = JSON.parse(line);
		return isLogLine(value) ? value : null;
	} catch {
		return null;
	}
}

function isLogLine(value: unknown): value is LogLine {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

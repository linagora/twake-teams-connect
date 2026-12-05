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
		const canary = `canary${randomUUID().replaceAll('-', '')}`;
		this.#canaries.push(canary);
		return canary;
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
			if (!isJsonObject(line)) violations.push(`not a JSON log line: ${line}`);
		}
		return violations;
	}
}

function isJsonObject(line: string): boolean {
	try {
		const value: unknown = JSON.parse(line);
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	} catch {
		return false;
	}
}

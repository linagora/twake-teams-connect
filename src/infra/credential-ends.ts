import { Gauge, type Registry } from 'prom-client';

import type { Logger } from './logger.js';

const DAY_MS = 24 * 60 * 60_000;
// From this day on, scripts/setup-linagora-app.ps1 makes a credential's successor.
const RENEWAL_DAYS = 30;

// What an app registration proves itself with to Microsoft, and when Microsoft stops taking it.
export interface CredentialEnd<Name extends string = string> {
	readonly credential: Name;
	readonly endsAt: Date;
}

export type CredentialState = 'valid' | 'ending' | 'ended';

export function computeCredentialState({ endsAt }: CredentialEnd): CredentialState {
	const leftMs = endsAt.getTime() - Date.now();
	if (leftMs <= 0) return 'ended';
	return leftMs < RENEWAL_DAYS * DAY_MS ? 'ending' : 'valid';
}

// The end of each credential in Unix time, as a certificate exporter gives one, so that an alert
// computes the time left when it reads it.
export function registerCredentialEnds(registry: Registry, ends: readonly CredentialEnd[]): void {
	const gauge = new Gauge({
		name: 'teams_connect_credential_end_timestamp_seconds',
		help: 'When Microsoft stops taking each credential of an app registration, in Unix time, by credential',
		labelNames: ['credential'],
		registers: [registry]
	});
	for (const { credential, endsAt } of ends) gauge.set({ credential }, endsAt.getTime() / 1_000);
}

// Says at once, then once a day, which credentials end within thirty days or have ended: once one
// has, Microsoft refuses every call its app makes with it, all at once (#553).
export function watchCredentialEnds(logger: Logger, ends: readonly CredentialEnd[]): void {
	const tell = (): void => {
		for (const end of ends) {
			const state = computeCredentialState(end);
			const ids = { credential: end.credential, endsAt: end.endsAt.toISOString() };
			if (state === 'ending') logger.warn(ids, 'credential ends soon, renew it');
			if (state === 'ended') logger.error(ids, 'credential ended, renew it');
		}
	};
	tell();
	// The process ends without waiting for it.
	setInterval(tell, DAY_MS).unref();
}

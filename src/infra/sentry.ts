import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';

import type { SentrySettings } from '../config.js';
import type { ServiceName } from './logger.js';

export function initSentry(service: ServiceName, settings: SentrySettings | null): void {
	if (settings === null) return;
	Sentry.init({
		dsn: settings.dsn,
		environment: settings.environment ?? undefined,
		release: settings.release ?? undefined,
		dataCollection: {
			userInfo: false,
			cookies: false,
			httpHeaders: false,
			httpBodies: [],
			urlQueryParams: false,
			databaseQueryData: false,
			queues: false,
			stackFrameVariables: false
		},
		maxBreadcrumbs: 0,
		initialScope: { tags: { service } },
		beforeSend: scrubEvent,
		beforeSendTransaction: () => null
	});
}

// Sentry follows the logs' rule: ids, and the types and codes of errors. Beyond what the SDK is
// told not to collect, the request, the user and the extra data go, and so do the error messages:
// the database's carry the parameters of the failed query, the homeserver's carry user ids.
function scrubEvent(event: ErrorEvent): ErrorEvent {
	return {
		...event,
		request: undefined,
		user: undefined,
		extra: undefined,
		breadcrumbs: undefined,
		message: undefined,
		logentry: undefined,
		exception:
			event.exception === undefined
				? undefined
				: {
						values: event.exception.values?.map((exception) => ({
							...exception,
							value: undefined
						}))
					}
	};
}

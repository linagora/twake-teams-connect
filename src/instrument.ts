import { loadSentrySettings } from './config.js';
import { initSentry } from './infra/sentry.js';

// Loaded with `--import` before main.ts, so that Sentry wraps the modules the bridge loads.
initSentry(loadSentrySettings(process.env));

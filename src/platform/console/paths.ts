// Where the platform's public listener serves the console: its pages, its settings and its API, which
// share one origin so that the API answers no cross-origin request (docs/architecture.md).
export const CONSOLE_PREFIX = '/console';
// Under the console's prefix.
export const CONSOLE_API_PREFIX = '/api';
export const CONSOLE_HOME_PATH = `${CONSOLE_PREFIX}/`;
// The redirect URI of the console's sign-in, a route of its own router.
export const CONSOLE_CALLBACK_PATH = `${CONSOLE_PREFIX}/callback`;

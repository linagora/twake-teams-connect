import { isProcessRunning } from './processes.js';

// Preloaded in each service the tests start, and in each bridge a platform of the tests starts, it
// ends the service once the process of the tests that its address names is gone. Vitest ends its
// workers as soon as its main process is gone, before the afterAll of any test file, so that nothing
// else would stop what they started.
const startedBy = Number(new URL(import.meta.url).searchParams.get('startedBy'));

setInterval(() => {
	if (!isProcessRunning(startedBy)) process.kill(process.pid, 'SIGKILL');
}, 1_000).unref();

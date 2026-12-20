import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// A built console as the platform serves it, much smaller: the contract between the platform and the
// console's build is the files' names and the placeholder of the nonce in the page, which the
// platform replaces at each request (console/README.md). The black-box suite serves this one, so
// that it needs no build of the console; the console's own journeys serve the real one.
export const FIXTURE_SCRIPT_PATH = 'static/js/index.0123456789ab.js';
export const FIXTURE_SCRIPT = 'window.__consoleFixture = true;\n';
export const FIXTURE_FAVICON_PATH = 'favicon.svg';

const FIXTURE_FILES: Readonly<Record<string, string>> = {
	'index.html': `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="csp-nonce" content="__CSP_NONCE__">
<title>Console</title>
<script src="/console/env.js"></script>
<script defer src="/console/${FIXTURE_SCRIPT_PATH}"></script>
</head>
<body><div id="root"></div></body>
</html>
`,
	[FIXTURE_SCRIPT_PATH]: FIXTURE_SCRIPT,
	[FIXTURE_FAVICON_PATH]: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>\n'
};

// Writes the fixture in a directory of its own, and gives its path.
export async function makeFixtureConsole(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), 'teams-connect-console-'));
	for (const [path, content] of Object.entries(FIXTURE_FILES)) {
		await mkdir(dirname(join(directory, path)), { recursive: true });
		await writeFile(join(directory, path), content);
	}
	return directory;
}

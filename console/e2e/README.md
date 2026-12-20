# The console's journeys

Playwright, with axe, against the platform and the fakes of what it meets, booted as one stack. A journey drives the console in a browser as a person does, in French and English, on a desktop, a tablet and a phone 320 CSS px wide, and checks that each screen it shows has no WCAG 2.0 or 2.1 A or AA violation, that the browser logs no content security policy violation, and that the page asks no address but the platform's and the SSO's.

```sh
(cd .. && npm ci && npm run build)    # the console, which the platform serves
npm ci
npx playwright install chromium
./scripts/start.sh                    # the stack: Postgres in Docker, the fakes, the platform
npx playwright test
./scripts/stop.sh
```

`start.sh` runs `test/e2e-stack/main.ts` from the repository's root, which needs the root's own `npm ci`: it runs the platform with the harness of the platform's black-box suite, from its sources, with the console built in `console/dist` (`E2E_CONSOLE_DIR` names another build). With `E2E_APP_IMAGE=<image>` it runs the platform as that image does instead, with the console the image carries, as non-root on a read-only root filesystem on the host's network (Linux), which is how CI runs the journeys: `docker build -t console-e2e .` at the root, then `E2E_APP_IMAGE=console-e2e ./scripts/start.sh`. The stack listens on `127.0.0.1` only and is ready when a person signed in at the fake SSO gets the platform's `GET /console/api/me`. It writes where the stack is in `.stack/stack.json`, which the journeys read, and its log in `.stack/stack.log`.

The journeys run at once, with the people the SSO's fake offers: a platform admin, the owners of three organizations, an admin of two, a person without a role, one for whom the directory fails, and one whose access token the SSO cannot answer for. The organizations that these owners and admins administer are those of a fake of Twake Workplace's directory, which checks the platform's HMAC signature as ldap-rest does (`test/harness/fake-ldap-rest.ts`): Acme Industries, whose bridge waits for its home tenant with a partner tenant, Globex, which has none, and Shaky Works, whose users the directory gives badly. A bridge that the directory knows nothing of, Orphan, is for the platform admin. A journey acts on its own browser's session alone: to end a session at the SSO it names the session its browser holds (`endSsoSession` and `sendBackChannelLogout` in `pages/sso.ts`), never a person. [pages/README.md](pages/README.md) lists the `data-testid`s the journeys read from the console.

The stack deploys no organization until a journey asks: the fake chat control plane's list is empty, and a journey makes the organizations it needs, each under an id of its own, through the stack's control server (`seedOrganization` in `helpers/seed.ts`, `test/e2e-stack/control.ts`), with the deployment's status and, if it should have one, its bridge: one that waits for its home tenant, or one whose creation stopped at its registration. It also makes the changes of the command line that the trace shows (`seedChanges`), each a creation the admin API refuses, which it records all the same. Journeys that run at once never meet in a row. The platform proposes an organization's bridge values from the patterns the stack gives it, which `computeProposal` reads from the state file, and the stack's homeserver is a fake that answers its versions (`test/harness/fake-homeserver.ts`), beside an address where none answers.

`tests/screenshots.spec.ts` takes the organization's screens in French, on a desktop 1440 CSS px wide, with the stack's data, when `E2E_SCREENSHOT_DIR` names where to put them: `E2E_SCREENSHOT_DIR=/some/folder npx playwright test screenshots --project=desktop`. A person who judges the screens looks at them; the journeys assert what they hold.

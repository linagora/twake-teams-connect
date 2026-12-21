# The console

The web application of the platform admins and the organization admins: a single-page application in React 19, built to the twake-react-app standard, that the platform serves under its public address at `/console` (ADR 0011, [architecture.md](../docs/architecture.md#the-console)). It signs people in through Twake's single sign-on, in French and English. Twake Pro and the Twake dashboard are to take its place, so that it gets fixes only (ADR 0012).

It is a package of its own, with its own dependencies and lockfile, and `e2e/` is another, with the journeys that drive it in a browser. The platform's image builds the console in a stage of its own and carries the result at `./console` ([decisions.md](../docs/decisions.md), 2026-12-20).

## Running it

```sh
npm ci
npm run check    # lint, types and build, as CI runs them
npm run dev      # a dev server on /console/, which reads its settings and calls its API on a platform
```

`npm run dev` reaches the platform at `CONSOLE_PLATFORM_URL`, `http://127.0.0.1:8080` by default. The journeys run against a stack of their own: build the console, then `cd e2e && ./scripts/start.sh && npx playwright test; ./scripts/stop.sh` (see [e2e/README.md](e2e/README.md)).

## Where things are

```
src/
  domain/        what a person is and may do: pure TypeScript, no I/O
  application/   the use cases, one for each file, and the ports they need
  adapters/      the ports' implementations: the SSO, the platform's API, analytics
  ui/            React: the screens, the layout, the sections, the queries
  ds/            the local design system, where twake-mui lacks something
  locales/       one dictionary for each language, with the same keys
  app/           the composition root: it builds the adapters and the providers
```

ESLint keeps each folder to what it may import (`eslint.config.js`): `ui/` never imports `adapters/`, MUI belongs to `ds/`, `sx`, `style` and `styled` stay out of everything but `ds/`, and each library has the one folder it lives in.

## Adding a section

A section is a screen with a link in the sidebar, for the people who have one of its roles. It is about the console as a whole (`scope: 'console'`, an address under `/console/`), or about one organization (`scope: 'organization'`, an address under `/console/organizations/{id}/`, which the sidebar lists in a group under the organization's name, while the person is in it): the organization's sections are behind the gate that reads the organization first, `ui/organization/OrganizationGate.tsx`, which says why when the person may not open it, and a screen of theirs reads the organization with `useLoadedOrganization()` (`ui/organization/queries.ts`) and the same query as the gate's, so that the platform is asked once. A section that a role has but that is of no use to some of its people says so with `appliesTo`.

1. Make the folder `src/ui/sections/<name>/` with `section.ts`, which exports a `Section` (`ui/sections/section.ts`), and the screen it names. The section's `id` joins `ViewName` in `application/analytics/events.ts`, which names the view that analytics report. Read the person with `useLoadedPerson()`, the API through a query in a `queries.ts` of the folder that calls a use case, as `ui/person/queries.ts` does, and set the window's title and the view with `useDocumentTitle` and `usePageView`. The sidebar reports each opening of the section, and an action of the screen that a person triggers is an event of the same catalogue, reported where the person triggers it.
2. Add the section to `SECTIONS` in `src/ui/sections/registry.ts`, in the order the sidebar lists it, the console's sections after the home and the organization's after its own. The router and the sidebar follow.
3. Add its texts to `src/locales/en.json` and `fr.json`: the type check fails when one lacks a key the other has.
4. A call to the platform is a method of the `ConsoleApi` port (`application/ports/console-api.ts`), a use case that calls it, its entry in `UseCases` and `app/use-cases.ts`, and its implementation in `adapters/http/console-api.ts`, whose ky instance carries the person's access token.
5. A journey for it, and its `data-testid`s in `e2e/pages/README.md`.

## Adding a route to the console's API

The platform serves it, in `src/platform/console/`: a file of its own, `<name>-routes.ts`, that exports `register<Name>Routes(api, context)` as `session-routes.ts` does, and a call to it in `registerConsoleApi` (`api.ts`). A route behind `context.requirePerson` answers 401 without an access token the SSO vouches for, and reads the person with `getPerson(request)`, whose `roles` are the platform admin's, which the platform's settings give; behind `context.requireRole(role)` it also answers 403 to a person without that role, and a scope narrower than a role is the route's to check. An organization admin's role comes from Twake Workplace's directory, which may not answer: `requireAccess(context, request, reply)` asks for it, and answers 503 and gives `null` then, since the person is neither let in nor turned away. A route reads the platform through `context.platform.reads`, and changes it through `context.platform.changes`, and has nothing else of the platform's: a new read or change is a method of `ConsoleReads` or `ConsoleChanges` (`reads.ts`, `changes.ts`), and a change takes the request, so that it is made as the person who signed in and recorded in the trace with them as its author. Its black-box test is a file or a `describe` of `test/platform-console*.test.ts`, which signs a person in through the SSO's fake (`test/harness/fake-sso.ts`) and calls the route over HTTP.

A route that names an organization is not registered like the others: it goes in the organization's scope, `organization-routes.ts`, under `/console/api/organizations/{id}`, where one hook checks the person against the organization before the route's handler and before its body is read, for every route of the scope, whatever its method, those that exist no more than those that do not yet. A section adds its file's `register<Name>Routes(scope, context)` to that scope, next to `registerOrganizationOverviewRoutes`, and reads the organization with `getOrganizationScope(request)`: its `id` is one the person may open, and `directoryOrganization` is what the directory tells of it to an organization admin, null for a platform admin. A route that names an organization outside the scope has no check, and the platform does not start with one: it stops at registration. What the section needs of the directory, `context.workplaceDirectory` gives: `fetchAdmins(id)`, the organization's owner and admins, and `fetchUsers(id, { page, limit, search })`, a page of its users matching a search of at least `MIN_SEARCH_LENGTH` characters (`directory/ldap-rest.ts`), which no cache keeps, and `fetchMatches(id, text)`, every person a search matches, which the cache keeps and which tells whether the person of a Matrix account is still listed without reading the organization whole (`directory/matrix-accounts.ts` says which accounts a person may have). Its black-box test is a file or a `describe` of `test/platform-console*.test.ts`, which signs a person in through the SSO's fake (`test/harness/fake-sso.ts`) and calls the route over HTTP.

A change keeps its author because a route has no other way to make one, and ESLint (`eslint.config.js` at the repository's root) refuses what would give it one. A route file, named `<name>-routes.ts` wherever it lies under `src/platform/console/`, may import no value from a module outside the console's folder, `infra/errors.js`, the directory client's `directory/ldap-rest.js` (a route tells a failed read by its error class) and types excepted, so that it reaches no change of the platform and no handle on its database: for the platform's own state it has `context.platform`. The rest of its context is the console's session, the SSO and the revocations of access tokens, which a sign-out writes and which records nothing, since a sign-out changes nothing of the platform. Every file of the folder is refused the platform's changes that record nothing, `createBridge`, `deleteBridge` and `changeTenantsOrAllowlist`, whatever path names them, and `COMMAND_LINE`, which is the command line's author, and any `import()`, which the rule cannot read. A method of `ConsoleChanges` calls `createBridgeAs`, `deleteBridgeAs` or `changeTenantsOrAllowlistAs`, or `recordChange` for a change that has no `...As` of its own, with the person of `getPerson(request)` as the author, as the creation does in `changes.ts`.

A lint rule cannot tell which functions change the platform, so a new change of the platform that records nothing joins `UNAUTHORED_CHANGES` in `eslint.config.js` the day it is written. `askConnection`, which makes a connection URL, is not on it, since the spec traces a URL's use and not its making: the console's route for it makes it through `askConnectionAs`, which records `connection.ask` with the person as its author, and its route that revokes one through `revokeConnectionAs`, `connection.revoke`. What no rule sees is a method of `ConsoleChanges` that forgets to record, a file that registers routes and is not named `-routes.ts`, and a handle that someone adds to `ConsoleApiContext` (`context.ts`): review does, and the route's black-box test reads the trace as `GET /console/api/trace` gives it and checks the author, as `test/platform-console-trace.test.ts` does for the refusals and the creation.

## Adding a journey

A file of `e2e/tests/`, which imports `test` and `expect` from `../helpers/fixtures`: they fail a journey on a content security policy violation, a script error or a request to anyone but the platform and the SSO. Run it in each language, as `tests/sign-in.spec.ts` does, with the words of each in `helpers/texts.ts` (a section with many may keep them in a file of its own beside it, as the Allowlist's `helpers/allowlist-texts.ts`, so that two sections built at once do not edit the same one), and call `expectNoA11yViolations(page)` on each screen it shows. Add a journey for the keyboard alone, as `tests/trace.spec.ts` has. `pages/` holds what a journey reads from the console and from the SSO's fake. The stack that the journeys run on is `test/e2e-stack/main.ts`: a fake a section needs joins it there. The journeys run at once on one stack, so that each makes the organizations it needs under ids of its own, `seedOrganization` in `helpers/seed.ts`, through the stack's control server (`test/e2e-stack/control.ts`), and never looks for a row it did not make. A section whose rows only a bridge that runs can hold, as the links of the Allowlist, reads those of the one organization that the stack seeds for it (`test/e2e-stack/allowlist-organization.ts`), and the journeys that change it add people of their own. A state that the stack cannot give, as a directory that does not answer, is a platform answer that the journey changes in the browser (`helpers/allowlist-answers.ts`, `tests/allowlist-states.spec.ts`): the answer itself has its black-box test. The links of a bridge that runs and does not answer, in the Organizations list, are told the same way (`helpers/organizations-answers.ts`): the platform's black-box test pins that it counts none for a bridge that waits or whose creation stopped, and not for one that runs. A journey waits for what the screen shows, never for the address alone: the router changes the address before it commits the screen, and a form that the new address remounts, as the Trace's filter is, takes away what a journey typed in the meantime (`tests/trace.spec.ts`).

## What the platform's content security policy asks

The platform serves the console with a policy with no `unsafe-inline`: scripts from its own origin, and styles from its own origin and from the nonce its page carries.

- `index.html` holds `__CSP_NONCE__` in its `csp-nonce` meta tag, which the platform replaces at each request and which emotion takes for its style elements (`app/emotion-cache.ts`). A build without it does not start on the platform.
- `/console/env.js`, a script of the platform's, gives the SSO's issuer, the console's client and its redirect URIs, so that one build runs in every environment.
- No inline style, no inline script. A library that adds a `<style>` element without the nonce stops the journeys: `@linagora/twake-icons` does, which the build leaves out (`rsbuild.config.ts`), `src/app/twake-icons.css` holding its rules instead.

The gaps of twake-mui and twake-icons that the console works around are in [docs/twake-mui-gaps.md](docs/twake-mui-gaps.md).

## Analytics

Product analytics go through the `Analytics` port (`application/analytics/ports.ts`): `track` for what a person does, with the events of `application/analytics/events.ts` alone, `page` for a view, `identify` and `reset`. An event names the action and how it ended, never a name, an address or an id of a person, an organization or a tenant. The console runs on a silent adapter, which sends nothing and loads no analytics code; the PostHog adapter and the consent it asks of a person come with the first project key (docs/decisions.md, 2026-12-20), which no environment has yet.

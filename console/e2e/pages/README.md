# The `data-testid`s of the console

A contract between the console and its journeys: a screen keeps its `data-testid`, or the journey
that reads it changes in the same commit. A journey reads a `data-testid` for what a screen is, and
the words on it, in each language, from `helpers/texts.ts`.

| `data-testid` | Where | What it is |
| --- | --- | --- |
| `sso-login` | the SSO's page (the fake's) | The page that offers the people to sign in as |
| `person-<email>` | the SSO's page | The button that signs in as that person |
| `signing-in` | the console | The status while the browser goes to the SSO and back |
| `sign-in-failed-title` | the console | The heading of the page for a sign-in that failed |
| `retry-sign-in` | the console | The button that starts the sign-in again |
| `loading` | the console | The status while the platform tells who the person is |
| `session-ended-title`, `sign-in-again` | the console | The heading and the button of the page for a platform that no longer takes the person's access token |
| `unavailable-title`, `retry-person` | the console | The heading and the button of the page for a platform that does not answer |
| `skip-link` | every page | The link that skips to the content |
| `person-name` | the banner | Who is signed in |
| `person-role` | the banner | The person's roles |
| `sign-out` | the banner | The button that signs out |
| `nav-<section>` | the navigation | The link to a section, by the section's `id` |
| `home-title`, `home-role` | the home | The welcome and the person's role |
| `no-role-title`, `no-role-message` | the page for a person without a role | What it says |
| `not-found-title`, `not-found-back` | the page for an address the console has no page for | What it says, and the way back |
| `organizations-title`, `organizations-refresh` | Organizations | The heading, and the button that reads the list again |
| `organizations-table`, `organizations-loading`, `organizations-empty`, `organizations-error` | Organizations | The table's region, the status while the list loads, the text of an empty list, and the alert for a list that cannot be read |
| `organization-<id>` | the table | The row of an organization, by the id the control plane gives it |
| `organization-<id>-deployment`, `organization-<id>-bridge`, `organization-<id>-exits`, `organization-<id>-links` | its row | The cell of its deployment's status, the one of its bridge's state, and the ones of the bridge's exits in a row and its links, empty for an organization with no bridge |
| `create-bridge-<id>` | its row | The button that opens the form of its bridge's creation, for an organization with no bridge or one whose creation did not end |
| `create-bridge-organization` | the form of a creation | The domain of the organization it is for. The dialog is read by its role: the console shows one at a time |
| `create-bridge-server-name`, `create-bridge-homeserver-url`, `create-bridge-twake-chat-url` | the form | The inputs of the three values the platform admin corrects |
| `create-bridge-<field>-hint`, `create-bridge-<field>-error` | under each input | The hint, or, once the value is refused, what is wrong with it |
| `create-bridge-submit`, `create-bridge-cancel`, `create-bridge-close` | the form | The buttons: ask for the creation, leave, and close once the platform answered |
| `create-bridge-progress`, `create-bridge-failure`, `create-bridge-done` | the form | The status while the platform works, the alert for a creation that did not end, and the one for a bridge made |

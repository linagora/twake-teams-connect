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

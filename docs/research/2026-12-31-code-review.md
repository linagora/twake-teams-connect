# A review of the whole code, 2026-12-31

## 0. How to read this file

- What a review of the repository at `6c51d36e` found that holds, what it changed, and what it leaves.
- It is not the external audit, which stays a condition of the generalisation (docs/decisions.md, 2026-12-17). It comes before it, so that the audit starts from a code whose known gaps are closed, and from a list of what nobody has checked.
- READ marks what the code says. TEST marks what a test of the repository shows on the simulator, a real Synapse and a real Postgres. Nothing here ran against Microsoft.

## 1. How it was made

- By automated readers, one for each of eight areas: the messages from Teams, the messages from Twake Chat, the links and the sign-ins, the files, the platform's API, what the platform and its bridges ask of each other, the notification service of the Twake Chat tab, and the delivery (the image, the chart, the scripts, the workflows).
- Each took the place of someone who wants to get in, or to make the service stop, starting from the threats of the [readiness annex](../production-readiness-annex.md) (4.3).
- Each finding was read a second time in the code, or shown by a test, before anything changed. Each correction has its entry of `docs/decisions.md`, and its test where a test can show it.

## 2. What holds

The messages:

- READ, TEST: a Matrix user reaches a Teams chat only through their own link, looked up again for each message, reaction, edit and deletion; an edit or a deletion crosses only from the person who wrote the message.
- READ: text crosses as plain text both ways: no HTML and no mention of Teams reaches a portal room, and what goes to Teams as a paragraph is escaped.
- READ: a change notification of Graph carries a value of 256 bits of its own subscription, sealed in the database and compared in constant time. It only tells the bridge to read the message, with the token of the link that the subscription belongs to.

The accounts:

- READ, TEST: a sign-in carries a state of 256 bits that is kept hashed and serves once, with PKCE. The tenant and the address of the account that signed in are compared with the allowlist's before a link is made.
- READ: a refresh token is sealed with AES-256-GCM, bound to its person and its tenant, and the new one is stored before its access token is used.
- READ: the notification service takes a token of Teams only with its signature, its issuer, its audience, its expiry and the scope of a person, and refuses it when Microsoft's keys cannot be read.

The organizations:

- READ, TEST: each query of the platform is made for one bridge or one organization, an admin's organization is checked by its exact id at each call, and another organization's bridge is answered as one that does not exist.
- READ: the console holds its token in memory and sends it as a bearer: no cookie, a strict content security policy, no HTML made from data. The tokens of the admins and of the applications are compared in constant time.
- READ: a connection URL and the page of a setup are tokens of 256 bits, kept hashed.

The files:

- READ, TEST: a file URL is a value of 256 bits, kept hashed, that ends after its time, with the message's deletion or with the bridge's setting. Every address that does not serve gives the same page. The browser shows PDF files and four types of images, in a sandbox, and saves any other file.

The delivery:

- READ: no workflow runs the code of a pull request with a right to write. The packages are locked with their digests. The chart runs the image without root, without a capability and on a read-only file system. The PowerShell scripts have a dry run, which asks for a right to read alone.
- READ: the logs and Sentry hold ids, never a message, a token, an address or a name; the test harness fails a test whose logs do (TEST).

## 3. What it changed

- [#598](https://github.com/linagora/twake-teams-connect/pull/598): the notification service's push gateway bounds the size of a request and its number of devices.
- [#600](https://github.com/linagora/twake-teams-connect/pull/600): the conversion of a Teams message to text takes a time that follows its size.
- [#605](https://github.com/linagora/twake-teams-connect/pull/605): the job that builds an image cannot publish one, the actions and the tools of the workflows are pinned, and the chart can name the authority of a managed Postgres.
- [#607](https://github.com/linagora/twake-teams-connect/pull/607): Postgres ends the sessions of a machine that is lost in about two minutes, so that its successor does not wait for its locks.
- [#608](https://github.com/linagora/twake-teams-connect/pull/608): a bridge refuses to start with a key that does not open its links, and bounds what one person makes it store.
- [#609](https://github.com/linagora/twake-teams-connect/pull/609), [#610](https://github.com/linagora/twake-teams-connect/pull/610): a message whose handling keeps stopping the bridge is set aside; the images, the files, the addresses and the sizes that one message brings are bounded; a member whom Teams removed from a chat leaves its room with the next message, when the event of the removal was lost.
- [#611](https://github.com/linagora/twake-teams-connect/pull/611): a Teams text too long for a Matrix event crosses by its beginning, with a notice.
- [#612](https://github.com/linagora/twake-teams-connect/pull/612): a platform admin turns file URLs off for one organization alone.
- [#613](https://github.com/linagora/twake-teams-connect/pull/613), [#614](https://github.com/linagora/twake-teams-connect/pull/614): what a bridge or a caller can cost the platform is bounded, and a bridge's Postgres role opens its own database alone.
- [#615](https://github.com/linagora/twake-teams-connect/pull/615): a file attached in Teams crosses only if each internal user of the chat may open it there.
- [#617](https://github.com/linagora/twake-teams-connect/pull/617): the name of a person, of a chat or of a file that comes from Teams is one line of what shows.

## 4. What it leaves

For the production's deployment ([#249](https://github.com/linagora/twake-teams-connect/issues/249)):

- The Ingress bounds the rate of the requests, which the services do not, and ends the connections that are too slow.
- The Ingress's access logs hold the addresses it serves, some of which open without a sign-in while they last ([deploy.md](../deploy.md), step 7 of the platform).

For a run against Microsoft: what a refresh answers for an account taken out of the app's assignments, what the host of a download answers for a file it no longer gives, who a file's drive item names as its maker, and whether Graph gives the deleted messages in its lists.

For the external audit, first:

- The bridges share one container ([ADR 0015](../adr/0015-close-each-process-of-the-platforms-container-to-the-others.md)): a bridge that is taken over can still stop the others, and holds the certificate of LINAGORA's app.
- The platform relies on the directory and on the SSO for the roles and the addresses it is given.
- A copied file has no quota, by chat or by day, besides the homeserver's own. Since done, the same day: a chat copies at most 1 GiB of images and files in a day ([architecture.md](../architecture.md)).
- An image is published without a signature or a list of its components, and the deployments name it by its tag. Since done, the same day: [architecture.md](../architecture.md#delivery) tells how the image and the chart are signed, and [deploy.md](../deploy.md#the-build) how a deployment checks a signature and pins the image by its digest.

Accepted, with their reasons in `docs/decisions.md`: a file URL opens for whoever has it (2026-12-12), and nothing ends at Microsoft a refresh token already taken, but the account's deactivation (T05, 2026-12-13).

# The Twake Chat client's own tab in Teams, 2026-12-27

## 0. How to read this file

- What the first run of the Twake Chat client's own support for the Teams tab showed: the draft pull request [linagora/twake-space-chat#1832](https://github.com/linagora/twake-space-chat/pull/1832), with the test tenant's Teams colleague, in Teams on the web from 2026-12-26 at 23:36 to 2026-12-27 at 00:11, then in Teams for Mac on 2026-12-27 from 09:44 to 09:46, Paris time. The run of [2026-12-19](2026-12-19-teams-tab-dev-run.md) used the agent's changes to an older client.
- Status: partial. On the web, the run stopped at the page of the Twake sign-in, which asks for a password only the maintainer types. In Teams for Mac, the Teams colleague's Twake Chat session of 2026-12-19 was still there, and what follows a sign-in was seen (section 3). The end of a sign-in with this client is shown on a local stack only (section 4), and stays to be run in Teams.
- RUN marks what Teams showed. LOCAL marks what the local stack showed, which proves the client, the homeserver and the notification service together, and nothing of what Teams does. A Microsoft fact cites its page and the date it was read.
- No account, tenant or address of the dev platform is named here.

## 1. What ran

- The client, built from the pull request at `0cce6d2b`, then at its next head `cab88cfc`, on the dev platform's test organization alone, with the three settings of the tab. The homeserver's list of trusted sign-in pages already covered `/embed/teams-callback`, so the homeserver did not change.
- The notification service: on the web, main's build `24a9fd3`, unchanged since the run of 2026-12-19; in Teams for Mac, main's build `b95066b`.
- The Teams app of the dev platform, uploaded to the test tenant's catalog, unchanged too.

## 2. Teams on the web

- RUN, Teams' new address: Teams on the web now runs at `teams.cloud.microsoft`, and tells its users so. The tab shows there. The client lets `https://*.cloud.microsoft` frame it, and TeamsJS 2.60.0 takes that origin for Teams'; the app's manifest needed no change.
- RUN, first screen: the tab shows its whole sign-in screen 367 ms after the click on the app, the median of nine openings (329 to 672 ms), with the browser's cache. The browser asks for no permission to notify.
- RUN, sign-in: the button opens Teams' window on the Twake sign-in page. Closed by hand, the window brings the tab back to its sign-in screen without an error.
- RUN, the app's id: the window can refuse an app that is not in `TEAMS_APP_IDS`. The id Teams gives to the window (`app.appId` of the context) is the one the tenant's catalog gave to the app, and not the manifest's:

  | Ids the client admits | The window |
  |---|---|
  | The manifest's and the catalog's | Goes on to the sign-in page |
  | The catalog's alone | Goes on to the sign-in page |
  | The manifest's alone | Closes by itself, and the tab says that the sign-in is refused |
  | Another id alone | The same |

  For an app of the Teams Store, Microsoft writes that the two are one: "When apps are published to the global store, the id of the app matches the id in the app manifest" ([teamsApp](https://learn.microsoft.com/en-us/graph/api/resources/teamsapp?view=graph-rest-1.0), updated 2026-04-03, read 2026-12-27).
- RUN, the way back from the window: the refusal above reaches the tab through Teams, at the new address. A sign-in that succeeds takes the same way, with TeamsJS's other call; it was not run.
- RUN, links: three clicks on older notifications of the activity feed each loaded the tab again on the conversation of that notification, read in the frame's path. The conversation itself needs a session, and was not seen. No notification was sent for this run.

## 3. Teams for Mac

- RUN, the session: the tab opens on the list of conversations and asks for no sign-in. The session was made on 2026-12-19 with the earlier client. It outlived the change of client and a restart of the Mac.
- RUN, pairing: the tab pairs again by itself, three seconds after the click on the app, by the service's log.
- RUN, a conversation: it opens from the list, with its messages, its reactions, an edited message and a deleted one.
- RUN, a notification: a click on a notification of 2026-12-19, in the activity feed, opens its conversation in the tab.
- RUN, first opening: the client shows its welcome dialog once, "Make Twake Chat yours", over the list.
- RUN, language: the tab showed English in a Teams set to French, because the account's Twake settings say English, and they come before the browser's language.
- No message was written and no notification was sent.

## 4. The local stack

The client's image, the homeserver and the notification service of the dev platform's versions, the service's simulator of Microsoft, a local identity provider, sixty conversations, and a page that plays Teams at its two addresses.

- LOCAL, the whole journey, six times, four with `0cce6d2b` and two with `cab88cfc`: the window closes by itself after the sign-in; the list shows; the tab pairs, and does not pair again at its next opening; a conversation opens; a message gives one activity notification, whose link opens its conversation; reading sends none.
- LOCAL, a notification opens the tab while nobody is signed in: the sign-in leads to that conversation.
- LOCAL, one sign-in for each address of Teams: Chrome keeps a frame's storage apart for each site that shows it. After a sign-in at `teams.cloud.microsoft`, the same browser at `teams.microsoft.com` shows the sign-in screen. INFERENCE: a user whom Microsoft moves to the new address signs in to Twake Chat once more.
- LOCAL, signed in at both addresses: the homeserver holds two pushers, and one message gives one activity notification.
- LOCAL, times, signed in, medians of five openings, on a busy machine:

  | Network | Browser's cache | First text | List | First conversation |
  |---|---|---|---|---|
  | The machine's own | yes | 83 ms | 250 ms | 617 ms |
  | The machine's own | no | 149 ms | 742 ms | 1.6 s |
  | 10 Mbit/s, 40 ms | yes | 225 ms | 490 ms | 942 ms |
  | 10 Mbit/s, 40 ms | no | 1.0 s | 4.0 s | 4.8 s |
  | 4 Mbit/s, 100 ms | yes | 405 ms | 591 ms | 943 ms |
  | 4 Mbit/s, 100 ms | no | 2.2 s | 8.8 s | 9.4 s |

  The very first opening, signed out, shows its first text after 0.45 s, 1.3 s and 2.4 s on the three networks. The first text is the loading message, which waits for the client's code.

## 5. For case 2

- The Teams Store asks a tab to answer, or to show a loading message, within two seconds ([study](2026-12-22-teams-store-study.md)). The tab does, except at a first opening on a slow network. [#1834](https://github.com/linagora/twake-space-chat/pull/1834) adds a loading text to the page itself, before the code, to close that gap; no run has measured it on a slow network yet.
- `TEAMS_APP_IDS` holds the manifest's id for the app of the Store, and also the catalog's for an app that an admin uploads.
- The tab's text for a refused app said that the sign-in was not asked for in this tab, which sends the user around in circles. Since `834686cd`, written after the run, it names the cause and the app's id, and sends them to their administrator.
- Not run in Teams with this client: the end of a sign-in, a new activity notification, and Teams for Android and iOS.

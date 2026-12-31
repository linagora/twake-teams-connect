# Polls between Twake Chat and Teams, 2026-12-31

## 0. How to read this file

- What public documentation and code say, on 2026-12-31, of a poll in a Teams chat and of a poll in Twake Chat, for [#120](https://github.com/linagora/twake-teams-connect/issues/120): how a poll is made in Teams, whether the bridge can post one in a user's name, and what a poll of each side looks like to the bridge.
- Each fact has its page, the date the page gives for its last update, and was read on 2026-12-31. INFERENCE marks what the pages suggest without writing it. Nothing here was run against Microsoft: the last section lists what a run would show.

## 1. How people make a poll in a Teams chat

- With the Polls app, "powered by Microsoft Forms" ([Get help with the Polls app](https://support.microsoft.com/en-us/teams/platform/get-help-with-the-polls-app-for-microsoft-teams), updated 2026-11-12). In a chat, the person opens it from "Actions and apps", writes a question and at least two answers, up to 10, and sends it. The others choose an answer on the poll's card and press "Submit Vote"; the card shows the results as the votes come, and Microsoft Forms keeps them ([Create a poll in Microsoft Teams](https://support.microsoft.com/teams/apps-service/create-a-poll-in-microsoft-teams), updated 2026-11-10).
- In a meeting, people of another organization can vote in the chat, and cannot create nor edit a poll ([Poll attendees during a Teams meeting](https://support.microsoft.com/en-us/topic/9923b7d4-ea97-4aa2-b8b8-b45fefe7d454), updated 2026-09-11). No page read says what a guest or a person of another organization may do with a poll of a 1:1 or of a group chat.

## 2. The bridge cannot post a poll that people vote in

- The bridge posts in a chat as the linked account, with a delegated token, through [Send chatMessage](https://learn.microsoft.com/en-us/graph/api/chatmessage-post?view=graph-rest-1.0) (updated 2026-05-19). Such a message can hold a card, and one kind of action alone: the page says that Graph supports the OpenUrl action, and that "Bots are required for other card actions."
- A vote is such an other action: `Action.Execute` and `Action.Submit` send what a person chose to the bot that posted the card ([Card actions](https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-actions), updated 2026-12-22). The bridge has no bot in the chats ([ADR 0001](../adr/0001-act-through-each-internal-users-teams-account.md)): a poll of its own that Teams users vote in is out of reach.
- No Graph call that creates a poll of the Polls app was found. A card whose OpenUrl action leads to a page of the bridge, where the person would vote, stays possible. It would need that page, a way to know the person who opens it, and a way to write their vote in the poll of Twake Chat: that is a product of its own, and no ticket asks for it.

## 3. What a Teams poll looks like to the bridge

- A card reaches a reader of the chat as an attachment of the message, whose `contentType` names the kind of card ([Teams messaging overview](https://learn.microsoft.com/en-us/graph/teams-messaging-overview), updated 2026-05-02).
- INFERENCE: a poll of the Polls app is such an attachment, so that the bridge answers it as any element that exists only in Teams, with the notice that tells the person to open Teams (docs/architecture.md, "Portal rooms"). The run of section 5 would show it.

## 4. What a Twake Chat poll looks like to the bridge

- Matrix describes polls in [MSC3381](https://github.com/matrix-org/matrix-spec-proposals/blob/main/proposals/3381-polls.md), merged on 2023-12-05: a start event with a question and at most 20 answers, a response event for each vote, and an end event. The stable types, `m.poll.start` among them, wait for a room version that holds extensible events, which no stable room version does; until then clients send the unstable ones, `org.matrix.msc3381.poll.start` among them, whose content has another shape.
- Twake Chat's web client ([linagora/twake-space-chat](https://github.com/linagora/twake-space-chat), `src/adapters/matrix/polls.ts` at `d14f7ef1`) and its mobile app ([linagora/twake-on-matrix](https://github.com/linagora/twake-on-matrix), `lib/data/poll/models/poll_event_writer.dart` at v3.0.0) send the unstable types. The web client lets the author edit a poll as long as nobody has voted, with an `m.replace` that holds the whole poll again.
- The events reach the bridge as any event of the portal room. The bridge's own members of the room, its bot and the ghosts, cannot show a vote of a Teams user as that person's without the bridge writing it for them.

## 5. What a run would show

- What a poll made in a Teams chat looks like in a message that Graph gives, in a 1:1 and in a group chat, and whether each vote notifies the message again.
- Whether a guest account can create a poll in a partner's chat, and vote in one.

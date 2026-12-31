# An image or a file with a caption in Twake Chat, 2026-12-31

## 0. How to read this file

- How Twake Chat shows and notifies an image or a file whose event holds a text, for [#121](https://github.com/linagora/twake-teams-connect/issues/121): a Teams message with a text and one attachment could cross as such an event, where it crosses as two today.
- RUN marks what the web client did on 2026-12-31. READ marks what the code of the mobile app says, which nobody saw on a phone. Times are UTC.

## 1. What ran, and what was read

- RUN: Twake Chat's web client, [linagora/twake-space-chat#1834](https://github.com/linagora/twake-space-chat/pull/1834) at `968addc3`, in a headless Chrome, with a local Synapse 1.160.0 and two made-up accounts. A script sent six events with the client-server API, as a ghost of the bridge would, and read the room, the list of the rooms, the count of unread messages and the notifications that the browser was asked to show.
- READ: Twake Chat's mobile app, [linagora/twake-on-matrix](https://github.com/linagora/twake-on-matrix) at its release v3.0.0 of 2026-12-22, and the Matrix SDK that it takes, `matrix` 13.0.0.
- A caption is the `body` of an `m.image` or an `m.file` whose `filename` differs from it, with an optional `formatted_body` (Matrix specification, since v1.10; [the media note](2026-12-06-media-both-ways.md), C.3).

## 2. On the web, one message

- RUN, 00:38: an `m.image` with a caption shows the image and its text in one message, and an `m.file` shows the text and the file. A formatted caption keeps its bold, its link and its list. A caption of several lines is shown whole.
- RUN: each event counted as one unread message, and gave one notification, whose text is the `body` as the event holds it: with a `body` written in Markdown beside its `formatted_body`, the marks show in the notification.
- RUN: the list of the rooms shows the caption as the room's last message. An image without a caption shows as « Image » there, and its file's name in the notification.

## 3. On a phone, a notification without the text

- READ: the room shows the caption with the image or the file (`lib/pages/chat/events/message_content.dart`).
- READ: on Android, the notification takes its text from the SDK's `calcLocalizedBody` (`lib/utils/push_helper.dart`), which says that the person sent an image, or a file, whatever the caption holds. On iOS, the notification extension says « Image » or « File » in the phone's language, whatever the caption holds (`ios/NSE/RoomMessageEventStringBuilder.swift`).
- READ: the list of the rooms says « Photo » for an image, with or without a caption, and shows the caption of a file.

## 4. What follows

- With one event, a partner's « Voici le plan, peux-tu valider avant midi ? » sent with an image would reach a phone as « a envoyé une image »: the person would not see that they are asked something. With two events, the text is notified as it is, and the image after it.
- The two events cost one more unread message and one more notification. Between the two, losing the text costs more.
- The mobile app would need its notifications to give the caption when there is one, on Android and on iOS, and its list of the rooms to do so for an image. Once a release holds that, one event serves everyone, and the bridge's change is the one that #121 describes.

## 5. What was not run

- The mobile app on a phone, with an event that holds a caption.
- An older mobile app, which people keep until they update.

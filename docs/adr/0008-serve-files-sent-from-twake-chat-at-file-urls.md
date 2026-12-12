---
status: accepted
---

# Files sent from Twake Chat open at a file URL the bridge serves

A file an internal user sends in a portal room has to reach the Teams chat, and the guest account the bridge acts through cannot attach one: a licence-less guest account has no OneDrive, and its paper clip opens no picker but "Désolé... OneDrive est nécessaire pour le partage de fichiers" (run R7, 2026-12-12). A file the guest account puts in the library of a team it belongs to does reach a member of the team as a file card (run R6), but it needs `Files.ReadWrite.All`, which then gives every token of the link write access to every file the account reaches, even a token asked for reading (run R11), a team for each guest account, and a share to each chat member outside the team, which no run tried. So the bridge serves the file itself: the Teams message carries a file URL, an address no one can guess, which opens the file for whoever has it, for seven days by default, and stops when the internal user deletes the file's event. The bytes stay on the homeserver, which the bridge reads at each opening; the bridge keeps no copy.

## Consequences

- The bridge gets a public route that serves files, `/files`, beside the sign-in and Graph's notifications. The Ingress opens it, and `docs/architecture.md` records it as a difference from ADR 068.
- Whoever has a file URL opens the file until it expires: a reader of any tenant, without an account, but also whoever gets the URL forwarded, and whoever reads the Teams message, the tenant's compliance tools included, where Teams restricts a chat file to its intended users ([the media note](../research/2026-12-06-media-both-ways.md), S29). The bridge admin can turn file URLs off for an organization that refuses this; a file sent from Twake Chat then gets a notice and does not cross.
- A file the homeserver no longer has does not open, and a Teams message keeps a dead URL after seven days, whose page tells the reader to ask the sender again.
- The bridge asks no Files permission to send, and Teams shows a link rather than a file card with a preview.

## Considered Options

- A file in the library of a team the guest account belongs to (run R6): a file card in Teams, but `Files.ReadWrite.All`, a team for each guest account, and a share to the members outside the team that no run tried.
- A file URL that checks, after a Microsoft sign-in, that its reader is a member of the chat: closer to how Teams shares a chat file, but a sign-in for each reader and each partner tenant's consent to the app.
- A copy the bridge keeps until the URL expires: independent of the homeserver's retention, but a second store and a second copy of each file.

Sources: [the media note](../research/2026-12-06-media-both-ways.md), sections 4 (B.2) and 5 (C.2), and the results of runs R6, R7 and R11 of 2026-12-12; `docs/decisions.md`, 2026-12-12.

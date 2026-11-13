---
status: proposed
---

# Portal rooms are unencrypted, and the bridge creates them

The bridge creates every portal room without end-to-end encryption and keeps for itself the power to turn it on. The bridge has to read each message to relay it, and decrypting would mean holding device keys for every ghost and every linked user. Each portal room shows that it is bridged, and the bridge stores ids, never message bodies. A ghost invited into a room the bridge did not create declines, and the bridge bot points the inviter to the command that opens a Teams chat; if the server encrypts a portal room anyway, the bridge stops relaying it and says so. Twake Chat's usual flows create direct chats and groups unencrypted by default today, so most users see no change.

## Considered Options

- Encryption up to the bridge, which decrypts and re-encrypts: closer to what users may expect from Matrix, at the cost of key management for every ghost and every linked user.
- Adopting the rooms users create when they invite a ghost: a more natural way to start a chat, but the room's creator keeps the power to turn encryption on.

Sources, read on 2026-11-13: [Twake Chat side](../research/2026-11-13-twake-matrix-side.md).

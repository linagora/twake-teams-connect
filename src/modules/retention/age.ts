// Whether the purge may have erased the ids of what dates from then, a message or a room: never when
// the bridge admin set no retention, since the ids then live as long as the portal room.
export function isPastRetention(since: Date, retentionMs: number | null): boolean {
	return retentionMs !== null && Date.now() - since.getTime() > retentionMs;
}

// The bytes of a response's body, or null once they pass the limit. A body that declares more in
// its Content-Length is not read at all, and one that goes past the limit as it is read is
// cancelled there, so that the process holds the limit and one chunk at most, whatever the sender
// goes on to send.
export async function readBodyUpTo(
	response: Response,
	maxBytes: number
): Promise<Uint8Array | null> {
	const declared = Number(response.headers.get('content-length') ?? Number.NaN);
	if (declared > maxBytes) {
		await response.body?.cancel();
		return null;
	}
	const reader = response.body?.getReader();
	if (reader === undefined) return new Uint8Array();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (let read = await reader.read(); !read.done; read = await reader.read()) {
		total += read.value.byteLength;
		if (total > maxBytes) {
			await reader.cancel();
			return null;
		}
		chunks.push(read.value);
	}
	return Buffer.concat(chunks);
}

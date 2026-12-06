// The URL of a path under a base URL. The base keeps its own path, whether or not it ends with a
// slash: `new URL` alone drops the base's last segment when the slash is missing.
export function makeUrlUnder(base: string, path: string): URL {
	return new URL(path, base.endsWith('/') ? base : `${base}/`);
}

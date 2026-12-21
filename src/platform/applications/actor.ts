import { z } from 'zod';

// The longest address that can be one (RFC 5321's limit on a path, less its brackets).
const MAX_ADDRESS_LENGTH = 254;

const addressSchema = z.email().max(MAX_ADDRESS_LENGTH);

// The address of the person who acts, as an application names them in `x-actor`: URL-encoded, since
// a header holds no more than ASCII. An address that cannot be decoded, that is no address, and a
// header that holds more than one, are none, so that a call that names nobody and one that names
// a person nobody could be are refused the same way. In lowercase, as the directory reads it.
export function parseActor(header: string | readonly string[] | undefined): string | null {
	if (typeof header !== 'string') return null;
	let decoded: string;
	try {
		decoded = decodeURIComponent(header);
	} catch {
		return null;
	}
	const parsed = addressSchema.safeParse(decoded);
	return parsed.success ? parsed.data.toLowerCase() : null;
}

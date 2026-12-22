import { z } from 'zod';

import { TRACE_OUTCOMES } from '../schema.js';
import { TRACE_ACTIONS } from './store.js';

// The word that names the command line in a filter by person, where a person's address would stand,
// and the one that names LINAGORA in an organization admin's.
export const COMMAND_LINE_PERSON = 'command-line';
export const LINAGORA_PERSON = 'linagora';

// The longest address that can be one (RFC 5321's limit on a path, less its brackets), as the
// applications read the address of the person who acts.
const MAX_ADDRESS_LENGTH = 254;

// A person's address, in lowercase: the trace compares addresses without regard to capitals.
export const traceAddressSchema = z
	.email()
	.max(MAX_ADDRESS_LENGTH)
	.transform((address) => address.toLowerCase());

export const traceActionSchema = z.enum(TRACE_ACTIONS);
export const traceOutcomeSchema = z.enum(TRACE_OUTCOMES);

// An instant in ISO 8601 with its offset, `Z` or `+hh:mm`, whose seconds may be left out: a text
// with no offset is refused, since it names a different instant to each reader's time zone. The
// database keeps the years 1 to 9999, in UTC, whatever offset an instant is told in.
export const traceInstantSchema = z
	.union([z.iso.datetime({ offset: true }), z.iso.datetime({ offset: true, precision: -1 })])
	.transform((text) => new Date(text))
	.refine((instant) => instant.getUTCFullYear() >= 1 && instant.getUTCFullYear() <= 9999);

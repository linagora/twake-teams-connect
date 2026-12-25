// Whether Microsoft accepts an address for a guest account to invite. "The following special characters
// aren't permitted in the email address": a tilde, an exclamation point, a number sign, a dollar sign, a
// percent, a circumflex, an ampersand, an asterisk, parentheses, a plus sign, an equal sign, brackets,
// braces, a backslash, a slash, a pipe, a semicolon, a colon, quotation marks, angle brackets, a question
// mark and a comma, with these exceptions: "A period or a hyphen is permitted anywhere in the user name,
// except at the beginning or end of the name. An underscore is permitted anywhere in the user name"
// (invitation resource type, updated 2025-12-03, read 2026-12-25). An address that Microsoft would
// refuse is left, by itself, rather than stop the invitations of everyone else.
const NOT_PERMITTED = /[~!#$%^&*()+=[\]{}\\/|;:"<>?,]/;

export function isInvitableAddress(address: string): boolean {
	const at = address.lastIndexOf('@');
	if (at < 1 || at === address.length - 1) return false;
	if (NOT_PERMITTED.test(address)) return false;
	const name = address.slice(0, at);
	return !/^[.-]|[.-]$/.test(name);
}

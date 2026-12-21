import { z } from 'zod';

import { emailDomain } from '../../config.js';

// What is wrong with a value of a correction, which the console words in its own languages.
export type TenantIssue =
	| { readonly field: 'name'; readonly problem: 'empty' | 'taken' }
	| { readonly field: 'emailDomains'; readonly problem: 'none' | 'not a domain' };

// The name and the email domains a tenant is corrected to, as the bridge takes them.
export interface TenantCorrection {
	readonly name: string;
	readonly emailDomains: readonly string[];
}

export type CheckedCorrection =
	| { readonly kind: 'valid'; readonly correction: TenantCorrection }
	| { readonly kind: 'invalid'; readonly issues: readonly TenantIssue[] };

// A correction takes the two values a tenant admin corrects by hand and nothing else, so that a
// mistyped key corrects nothing.
const correctionBodySchema = z.strictObject({
	name: z.string(),
	emailDomains: z.array(z.string())
});

// Checks what the console's person typed as the bridge checks a tenant's, and gives it as the
// bridge takes it: the name trimmed, and the domains in lowercase, once each. A body that is not a
// name and a list of domains has no problem to tell, only that it is not one.
export function checkCorrection(body: unknown): CheckedCorrection {
	const shaped = correctionBodySchema.safeParse(body);
	if (!shaped.success) return { kind: 'invalid', issues: [] };
	const name = shaped.data.name.trim();
	const domains = [
		...new Set(
			shaped.data.emailDomains.map((domain) => domain.trim().toLowerCase()).filter((d) => d !== '')
		)
	];
	const issues: TenantIssue[] = [];
	if (name === '') issues.push({ field: 'name', problem: 'empty' });
	if (domains.length === 0) {
		issues.push({ field: 'emailDomains', problem: 'none' });
	} else if (domains.some((domain) => !emailDomain.safeParse(domain).success)) {
		issues.push({ field: 'emailDomains', problem: 'not a domain' });
	}
	return issues.length > 0
		? { kind: 'invalid', issues }
		: { kind: 'valid', correction: { name, emailDomains: domains } };
}

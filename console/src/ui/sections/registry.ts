import { hasRole, type Person } from '@/domain/person';
import { allowlistSection } from '@/ui/sections/allowlist/section';
import { homeSection } from '@/ui/sections/home/section';
import { organizationSection } from '@/ui/sections/organization/section';
import { organizationsSection } from '@/ui/sections/organizations/section';
import type { Section, SectionScope } from '@/ui/sections/section';
import { tenantsSection } from '@/ui/sections/tenants/section';
import { traceSection } from '@/ui/sections/trace/section';

// The console's sections, in the order its sidebar lists them. A new section joins here: a console
// section after the home, an organization section after the organization's own.
export const SECTIONS: readonly Section[] = [
	homeSection,
	organizationsSection,
	traceSection,
	organizationSection,
	tenantsSection,
	allowlistSection
];

export function listSections(scope: SectionScope): readonly Section[] {
	return SECTIONS.filter((section) => section.scope === scope);
}

export function getSectionsFor(person: Person): readonly Section[] {
	return SECTIONS.filter(
		(section) =>
			section.roles.some((role) => hasRole(person, role)) &&
			(section.appliesTo === undefined || section.appliesTo(person))
	);
}

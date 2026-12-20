import { hasRole, type Person } from '@/domain/person';
import { homeSection } from '@/ui/sections/home/section';
import { organizationsSection } from '@/ui/sections/organizations/section';
import type { Section } from '@/ui/sections/section';

// The console's sections, in the order its sidebar lists them. A new section joins here.
export const SECTIONS: readonly Section[] = [homeSection, organizationsSection];

export function getSectionsFor(person: Person): readonly Section[] {
	return SECTIONS.filter((section) => section.roles.some((role) => hasRole(person, role)));
}

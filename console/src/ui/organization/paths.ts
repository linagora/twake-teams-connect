// Where an organization's sections are, under the console: the organization's id is in the address.
export const ORGANIZATION_PATH = 'organizations/:organizationId';

// The address, under the console, of an organization's section, or of the organization itself.
export function makeOrganizationPath(organizationId: string, sectionPath = ''): string {
	const organizationPath = `/organizations/${encodeURIComponent(organizationId)}`;
	return sectionPath === '' ? organizationPath : `${organizationPath}/${sectionPath}`;
}

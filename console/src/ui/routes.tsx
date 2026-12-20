import type { RouteObject } from 'react-router';

import { ConsoleRoot } from '@/ui/ConsoleRoot';
import { OrganizationGate } from '@/ui/organization/OrganizationGate';
import { ORGANIZATION_PATH } from '@/ui/organization/paths';
import { NotFoundScreen } from '@/ui/screens/NotFoundScreen';
import { listSections } from '@/ui/sections/registry';
import type { Section } from '@/ui/sections/section';

function toRoute(section: Section): RouteObject {
	const { Screen } = section;
	return section.path === ''
		? { index: true, element: <Screen /> }
		: { path: section.path, element: <Screen /> };
}

// The console's routes, under /console: one for each section, the organization's sections behind
// the gate that reads the organization first, and a page for any other path.
export function makeRoutes(): RouteObject[] {
	return [
		{
			path: '/',
			element: <ConsoleRoot />,
			children: [
				...listSections('console').map(toRoute),
				{
					path: ORGANIZATION_PATH,
					element: <OrganizationGate />,
					children: listSections('organization').map(toRoute)
				},
				{ path: '*', element: <NotFoundScreen /> }
			]
		}
	];
}

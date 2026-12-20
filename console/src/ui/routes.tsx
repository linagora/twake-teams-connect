import type { RouteObject } from 'react-router';

import { ConsoleRoot } from '@/ui/ConsoleRoot';
import { NotFoundScreen } from '@/ui/screens/NotFoundScreen';
import { SECTIONS } from '@/ui/sections/registry';
import type { Section } from '@/ui/sections/section';

function toRoute(section: Section): RouteObject {
	const { Screen } = section;
	return section.path === ''
		? { index: true, element: <Screen /> }
		: { path: section.path, element: <Screen /> };
}

// The console's routes, under /console: one for each section, and a page for any other path.
export function makeRoutes(): RouteObject[] {
	return [
		{
			path: '/',
			element: <ConsoleRoot />,
			children: [...SECTIONS.map(toRoute), { path: '*', element: <NotFoundScreen /> }]
		}
	];
}

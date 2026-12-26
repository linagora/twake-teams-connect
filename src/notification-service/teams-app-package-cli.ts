import { readFileSync } from 'node:fs';

import { makeLogger, NOTIFICATION_SERVICE_NAME } from '../infra/logger.js';
import { loadTeamsAppPackageSettings } from './config.js';
import { ICON_FILES, makeApplicationIdUri, makeTeamsAppPackage } from './teams-app-package.js';

// The package is the only output on stdout, which whoever runs the command saves as the zip they
// upload, to an org catalog or to Partner Center: the log lines go to stderr.
const logger = makeLogger(NOTIFICATION_SERVICE_NAME, 'info', process.stderr.fd);
// The icons sit in `teams-app/`, at the root of the repository and of the image.
const ICONS_FOLDER = new URL('../../teams-app/', import.meta.url);

const settings = loadTeamsAppPackageSettings(process.env);
if (settings.ok) {
	const icons = {
		color: readFileSync(new URL(ICON_FILES.color, ICONS_FOLDER)),
		outline: readFileSync(new URL(ICON_FILES.outline, ICONS_FOLDER))
	};
	process.stdout.write(makeTeamsAppPackage(settings.value, icons));
	logger.info(
		{
			package: settings.value.storePages === null ? 'home-tenant' : 'teams-store',
			version: settings.value.version,
			applicationIdUri: makeApplicationIdUri(settings.value)
		},
		'teams app package written'
	);
} else {
	logger.fatal({ invalidSettings: settings.invalid }, 'invalid environment');
	process.exitCode = 1;
}

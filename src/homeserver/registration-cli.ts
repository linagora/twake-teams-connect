import { loadRegistrationSettings } from '../config.js';
import { makeLogger } from '../infra/logger.js';
import { makeRegistration, renderRegistrationYaml } from './registration.js';

// The registration is the only output on stdout, which the deployment saves as the file the
// homeserver loads: the errors go to stderr.
const settings = loadRegistrationSettings(process.env);
if (settings.ok) {
	process.stdout.write(renderRegistrationYaml(makeRegistration(settings.value)));
} else {
	makeLogger('info', process.stderr.fd).fatal(
		{ invalidSettings: settings.invalid },
		'invalid environment'
	);
	process.exitCode = 1;
}

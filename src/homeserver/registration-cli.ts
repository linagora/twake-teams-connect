import {
	loadDoublePuppetSettings,
	loadRegistrationSettings,
	type InvalidSetting
} from '../config.js';
import { BRIDGE_SERVICE_NAME, makeLogger } from '../infra/logger.js';
import {
	makeDoublePuppetRegistration,
	makeRegistration,
	renderRegistrationYaml
} from './registration.js';

// The registration is the only output on stdout, which the deployment saves as the file the
// homeserver loads: the errors go to stderr. Without an argument, the CLI writes the main
// registration; with double-puppet, the one that lets the bridge act as the allowlisted users.
const logger = makeLogger(BRIDGE_SERVICE_NAME, 'info', process.stderr.fd);

function reportInvalid(invalid: readonly InvalidSetting[]): void {
	logger.fatal({ invalidSettings: invalid }, 'invalid environment');
	process.exitCode = 1;
}

const kind = process.argv.slice(2).join(' ');
if (kind === '') {
	const settings = loadRegistrationSettings(process.env);
	if (settings.ok) process.stdout.write(renderRegistrationYaml(makeRegistration(settings.value)));
	else reportInvalid(settings.invalid);
} else if (kind === 'double-puppet') {
	const settings = loadDoublePuppetSettings(process.env);
	if (settings.ok) {
		process.stdout.write(renderRegistrationYaml(makeDoublePuppetRegistration(settings.value)));
	} else {
		reportInvalid(settings.invalid);
	}
} else {
	logger.fatal('usage: registration-cli [double-puppet]');
	process.exitCode = 1;
}

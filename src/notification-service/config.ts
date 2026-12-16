import { z } from 'zod';

import {
	checkServicePorts,
	listInvalidSettings,
	serviceShape,
	setting,
	tenantId,
	toServiceSettings,
	type ServiceSettings,
	type SettingsResult
} from '../config.js';

// The notification service reads none of the bridge's own settings: a sponsor runs it alone.
const notificationServiceSchema = z
	.object({ ...serviceShape, HOME_TENANT_ID: setting(tenantId) })
	.superRefine(checkServicePorts);

// Its `microsoft` client is the Teams app's Microsoft Entra app, a confidential client of the home
// tenant.
export interface NotificationServiceConfig extends ServiceSettings {
	readonly homeTenantId: string;
	// The port of the simulator's control surface, when the simulator plays Microsoft.
	readonly simulatorPort: number;
}

export function loadNotificationServiceConfig(
	env: NodeJS.ProcessEnv
): SettingsResult<NotificationServiceConfig> {
	const parsed = notificationServiceSchema.safeParse(env);
	if (!parsed.success) return { ok: false, invalid: listInvalidSettings(env, parsed.error) };
	const values = parsed.data;
	return {
		ok: true,
		value: {
			...toServiceSettings(values),
			homeTenantId: values.HOME_TENANT_ID,
			simulatorPort: values.SIMULATOR_PORT
		}
	};
}

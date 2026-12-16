import type { AdapterResult } from '../../product/port.js';

// The notification service's product port, beside the bridge's TeamsAdapter: Microsoft, as the
// Teams app's Microsoft Entra app reaches it with app-only tokens of the home tenant.
export interface TeamsAppAdapter {
	// Whether Microsoft gives the Teams app an app-only token, which every activity notification
	// needs: readiness depends on it. CREDENTIALS_REJECTED when Microsoft rejects the app's own
	// credentials, which only the bridge admin mends.
	checkHealth(): Promise<AdapterResult<null>>;
}

// What the logs name a call to Microsoft after: an operation of the port, or the request of the
// app-only token, which serves them all.
export type TeamsAppOperation = keyof TeamsAppAdapter | 'fetchAppToken';

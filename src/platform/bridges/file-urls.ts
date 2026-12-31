import { z } from 'zod';

import type { BridgeRunnerDeps } from './creation.js';
import { changeSetting } from './setting.js';
import { saveFileUrlsEnabled } from './store.js';
import type { ChangeResult } from './tenants-and-allowlist.js';

// What a platform admin asks: whether the bridge sends files as file URLs, and nothing else, so that a
// mistyped key changes nothing.
const fileUrlsRequestSchema = z.strictObject({ enabled: z.boolean() });

// Turns a bridge's file URLs off, for an organization that refuses addresses that open for whoever
// has them, or on again.
export function changeFileUrls(
	deps: BridgeRunnerDeps,
	bridgeId: string,
	request: unknown
): Promise<ChangeResult> {
	return changeSetting(deps, bridgeId, request, {
		name: 'file-urls',
		schema: fileUrlsRequestSchema,
		isHeld: (bridge, { enabled }) => bridge.fileUrlsEnabled === enabled,
		save: (id, { enabled }) => saveFileUrlsEnabled(deps.database, id, enabled)
	});
}

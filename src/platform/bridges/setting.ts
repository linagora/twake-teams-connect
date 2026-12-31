import type { z } from 'zod';

import { WAITING_FOR_HOME_TENANT } from '../schema.js';
import type { BridgeRunnerDeps } from './creation.js';
import { findBridge, type BridgeRow } from './store.js';
import { saveAndRestart, toChangeIssue, type ChangeResult } from './tenants-and-allowlist.js';

// A setting that a platform admin sets by a request of its own, which holds it and nothing else.
export interface SettingChange<Asked> {
	// For the logs.
	readonly name: string;
	readonly schema: z.ZodType<Asked>;
	readonly isHeld: (bridge: BridgeRow, asked: Asked) => boolean;
	// Null when the bridge neither runs nor waits for its home tenant any longer.
	readonly save: (bridgeId: string, asked: Asked) => Promise<BridgeRow | null>;
}

// Sets one of a bridge's settings, after the bridge's other work. A running bridge's process starts
// again with it, since the bridge reads its settings as it starts; a bridge that waits for its home
// tenant has no process, and starts with the setting it holds. A bridge that holds what is asked
// starts nothing again.
export function changeSetting<Asked>(
	deps: BridgeRunnerDeps,
	bridgeId: string,
	request: unknown,
	setting: SettingChange<Asked>
): Promise<ChangeResult> {
	return deps.locks.run(bridgeId, async () => {
		const bridge = await findBridge(deps.database, bridgeId);
		if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
		const isWaiting = bridge.state === WAITING_FOR_HOME_TENANT;
		if (bridge.state !== 'running' && !isWaiting) return { kind: 'not running', bridge };
		const asked = setting.schema.safeParse(request);
		if (!asked.success) {
			return { kind: 'invalid', issues: asked.error.issues.map(toChangeIssue) };
		}
		const isUnchanged = setting.isHeld(bridge, asked.data);
		const save = (): Promise<BridgeRow | null> => setting.save(bridge.id, asked.data);
		if (!isWaiting) return saveAndRestart(deps, bridge, { name: setting.name, isUnchanged }, save);
		if (isUnchanged) return { kind: 'changed', bridge, before: bridge };
		const saved = await save();
		return saved === null
			? { kind: 'not running', bridge }
			: { kind: 'changed', bridge: saved, before: bridge };
	});
}

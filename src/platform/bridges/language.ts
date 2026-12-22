import { z } from 'zod';

import { LANGUAGES } from '../../i18n/languages.js';
import { WAITING_FOR_HOME_TENANT } from '../schema.js';
import type { BridgeRunnerDeps } from './creation.js';
import { findBridge, saveLanguage, type BridgeRow } from './store.js';
import { saveAndRestart, toChangeIssue, type ChangeResult } from './tenants-and-allowlist.js';

// What a platform admin asks: the bridge's language, one of the seven, and nothing else, so that a
// mistyped key changes nothing.
const languageRequestSchema = z.strictObject({ language: z.enum(LANGUAGES) });

// Sets a bridge's language, after the bridge's other work. A running bridge's process starts again
// with it, since the bridge reads its settings as it starts; a bridge that waits for its home tenant
// has no process, and starts with the language it holds. A bridge that has the language asked
// starts nothing again.
export function changeLanguage(
	deps: BridgeRunnerDeps,
	bridgeId: string,
	request: unknown
): Promise<ChangeResult> {
	return deps.locks.run(bridgeId, async () => {
		const bridge = await findBridge(deps.database, bridgeId);
		if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
		const isWaiting = bridge.state === WAITING_FOR_HOME_TENANT;
		if (bridge.state !== 'running' && !isWaiting) return { kind: 'not running', bridge };
		const asked = languageRequestSchema.safeParse(request);
		if (!asked.success) {
			return { kind: 'invalid', issues: asked.error.issues.map(toChangeIssue) };
		}
		const { language } = asked.data;
		const isUnchanged = language === bridge.language;
		const save = (): Promise<BridgeRow | null> => saveLanguage(deps.database, bridge.id, language);
		if (!isWaiting) return saveAndRestart(deps, bridge, { name: 'language', isUnchanged }, save);
		if (isUnchanged) return { kind: 'changed', bridge, before: bridge };
		const saved = await save();
		return saved === null
			? { kind: 'not running', bridge }
			: { kind: 'changed', bridge: saved, before: bridge };
	});
}

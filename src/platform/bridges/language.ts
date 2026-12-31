import { z } from 'zod';

import { bridgeLanguage } from '../config.js';
import type { BridgeRunnerDeps } from './creation.js';
import { changeSetting } from './setting.js';
import { saveLanguage } from './store.js';
import type { ChangeResult } from './tenants-and-allowlist.js';

// What a platform admin asks: the bridge's language, one of the seven, and nothing else, so that a
// mistyped key changes nothing.
const languageRequestSchema = z.strictObject({ language: bridgeLanguage });

export function changeLanguage(
	deps: BridgeRunnerDeps,
	bridgeId: string,
	request: unknown
): Promise<ChangeResult> {
	return changeSetting(deps, bridgeId, request, {
		name: 'language',
		schema: languageRequestSchema,
		isHeld: (bridge, { language }) => bridge.language === language,
		save: (id, { language }) => saveLanguage(deps.database, id, language)
	});
}

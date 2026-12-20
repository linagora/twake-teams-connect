import createCache, { type EmotionCache } from '@emotion/cache';

// The platform gives each page a nonce, which its content security policy lets the styles carry
// (docs/architecture.md): emotion puts it on every style element it adds.
export function makeEmotionCache(): EmotionCache {
	const nonce = document.querySelector('meta[name="csp-nonce"]')?.getAttribute('content');
	return createCache({ key: 'tc', ...(nonce ? { nonce } : {}), prepend: true });
}

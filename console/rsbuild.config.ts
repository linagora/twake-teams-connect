import { fileURLToPath } from 'node:url';
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';

// The platform serves the build under /console/ on its public address (docs/architecture.md), and
// its settings and API under the same prefix.
const PLATFORM_URL = process.env['CONSOLE_PLATFORM_URL'] ?? 'http://127.0.0.1:8080';

// Plain @rsbuild/core until rsbuild-config-twake-app is published (twake-react-app, section 3).
export default defineConfig({
	plugins: [pluginReact()],
	source: { entry: { index: './src/app/main.tsx' } },
	html: { template: './index.html' },
	output: {
		assetPrefix: '/console/',
		distPath: { root: 'dist' },
		cleanDistPath: true,
		sourceMap: { js: false, css: false }
	},
	tools: {
		rspack: {
			module: {
				rules: [
					{
						// twake-icons adds a style element to the page when it is imported, with no nonce, which the
						// content security policy blocks: src/app/twake-icons.css holds its rules instead.
						test: /[\\/]@linagora[\\/]twake-icons[\\/]dist[\\/]Icon[\\/]styles\.js$/,
						loader: fileURLToPath(new URL('./build/empty-loader.mjs', import.meta.url))
					}
				]
			}
		}
	},
	server: {
		base: '/console',
		// A build served by `npm run dev` reads its settings and calls its API on a running platform.
		proxy: {
			'/console/env.js': PLATFORM_URL,
			'/console/api': PLATFORM_URL
		}
	}
});

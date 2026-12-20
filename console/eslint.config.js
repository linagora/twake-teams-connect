import js from '@eslint/js';
import query from '@tanstack/eslint-plugin-query';
import prettier from 'eslint-config-prettier';
import jsxA11yX from 'eslint-plugin-jsx-a11y-x';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import ts from 'typescript-eslint';

// The platform's own rules (../eslint.config.js), and the twake-react-app standard's: the hexagonal
// layers, the local design system, accessibility, TanStack Query. Not eslint-config-cozy-app, whose
// Prettier rule formats code the repository's does not (docs/decisions.md).

// Where each package may go in the console. A rule replaces the one of the folders before it, so
// that each folder lists all it may not import.
const NO_COZY = { group: ['cozy-*', 'cozy-ui/**'], message: 'cozy-ui is not used.' };
const NO_MUI = {
	group: ['@mui/*', '@mui/**'],
	message: 'Import components from @linagora/twake-mui; MUI itself belongs to ds/.'
};
const NO_EMOTION = { group: ['@emotion/*'], message: 'Emotion belongs to app/ and ds/.' };
const NO_POSTHOG = {
	group: ['posthog-js'],
	message: 'posthog-js belongs to adapters/posthog/.'
};
const NO_SIGN_IN_LIBRARIES = {
	group: ['openid-client', '@linagora/twake-oidc'],
	message: 'The sign-in belongs to adapters/oidc/ and adapters/http/.'
};
const NO_KY = { group: ['ky'], message: 'ky belongs to the adapters.' };
const NO_INNER_LAYERS = {
	group: ['@/adapters/**', '@/app/**'],
	message: 'ui/ calls use cases, never adapters.'
};
const NO_OUTER_LAYERS = {
	group: ['@/ui/**', '@/app/**', '@/ds/**'],
	message: 'adapters/ implement the ports: they never reach into ui/, app/ or ds/.'
};

function restrict(...patterns) {
	return ['error', { patterns }];
}

// A layer imports only what its pattern lets through: a relative path, or the layers it names.
function allowOnly(message, ...layers) {
	const allowed = layers.map((layer) => layer.replaceAll('/', '\\/')).join('|');
	return restrict({ regex: `^(?!\\.|${allowed}).*`, message });
}

const NAMED_EXPORTS = [
	{ selector: 'ExportDefaultDeclaration', message: 'Use named exports.' },
	{ selector: 'TSEnumDeclaration', message: 'Use a union of string literals.' }
];
const NO_STYLING = [
	{
		selector: "JSXAttribute[name.name='sx']",
		message: 'No sx outside ds/: use twake-mui props, or twake-css classes.'
	},
	{
		selector: "JSXAttribute[name.name='style']",
		message: 'No inline style: use twake-css classes, or a component of ds/.'
	}
];

export default ts.config(
	{ ignores: ['dist', 'node_modules', 'e2e'] },
	js.configs.recommended,
	...ts.configs.recommended,
	prettier,
	query.configs['flat/recommended'],
	{
		...jsxA11yX.configs.strict,
		files: ['**/*.{ts,tsx}']
	},
	{
		files: ['**/*.{ts,tsx}'],
		languageOptions: { globals: { ...globals.browser } },
		plugins: { 'react-hooks': reactHooks },
		rules: {
			...reactHooks.configs.recommended.rules,
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
			],
			'@typescript-eslint/explicit-module-boundary-types': 'error',
			'@typescript-eslint/no-explicit-any': 'error',
			'no-console': 'error',
			eqeqeq: ['error', 'always'],
			'no-restricted-syntax': ['error', ...NAMED_EXPORTS, ...NO_STYLING],
			'no-restricted-imports': restrict(NO_COZY)
		}
	},
	{
		files: ['src/domain/**/*.{ts,tsx}'],
		rules: {
			'no-restricted-imports': allowOnly('domain/ imports nothing but domain/.', '@/domain/')
		}
	},
	{
		files: ['src/application/**/*.{ts,tsx}'],
		rules: {
			'no-restricted-imports': allowOnly(
				'application/ imports domain/ and itself only.',
				'@/domain/',
				'@/application/'
			)
		}
	},
	{
		files: ['src/adapters/**/*.{ts,tsx}'],
		rules: {
			'no-restricted-imports': restrict(NO_COZY, NO_MUI, NO_EMOTION, NO_POSTHOG, NO_OUTER_LAYERS)
		}
	},
	{
		files: ['src/adapters/posthog/**/*.{ts,tsx}'],
		rules: {
			'no-restricted-imports': restrict(NO_COZY, NO_MUI, NO_EMOTION, NO_OUTER_LAYERS)
		}
	},
	{
		files: ['src/ui/**/*.{ts,tsx}'],
		rules: {
			'no-restricted-imports': restrict(
				NO_COZY,
				NO_MUI,
				NO_EMOTION,
				NO_POSTHOG,
				NO_SIGN_IN_LIBRARIES,
				NO_KY,
				NO_INNER_LAYERS
			)
		}
	},
	{
		files: ['src/app/**/*.{ts,tsx}'],
		rules: {
			'no-restricted-imports': restrict(NO_COZY, NO_MUI, NO_POSTHOG, NO_SIGN_IN_LIBRARIES, NO_KY)
		}
	},
	// ds/: components with no business data, which may reach for MUI and its styling.
	{
		files: ['src/ds/**/*.{ts,tsx}'],
		rules: {
			'no-restricted-syntax': ['error', ...NAMED_EXPORTS],
			'no-restricted-imports': restrict(NO_COZY, NO_POSTHOG, NO_SIGN_IN_LIBRARIES, NO_KY, {
				group: [
					'@/domain/**',
					'@/application/**',
					'@/adapters/**',
					'@/ui/**',
					'@/app/**',
					'twake-i18n',
					'react-router',
					'react-router/**',
					'@tanstack/*'
				],
				message: 'ds/ holds behaviour and no business data: no use case, query, router or i18n.'
			})
		}
	},
	{
		files: ['*.config.{js,ts}'],
		languageOptions: { globals: { ...globals.node } },
		rules: { 'no-restricted-syntax': 'off' }
	}
);

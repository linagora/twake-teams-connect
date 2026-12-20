import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import playwright from 'eslint-plugin-playwright';
import ts from 'typescript-eslint';

// The journeys follow the repository's rules (../../eslint.config.js) and Playwright's: no wait for
// a time, no test left focused or skipped, an assertion in each test.
export default ts.config(
	{ ignores: ['node_modules', 'test-results', 'playwright-report', '.stack'] },
	js.configs.recommended,
	...ts.configs.recommended,
	prettier,
	{
		...playwright.configs['flat/recommended'],
		files: ['tests/**/*.ts']
	},
	{
		languageOptions: { globals: { ...globals.node } },
		rules: {
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
			],
			'@typescript-eslint/explicit-module-boundary-types': 'error',
			'@typescript-eslint/no-explicit-any': 'error',
			'no-console': 'error',
			eqeqeq: ['error', 'always'],
			'no-restricted-syntax': [
				'error',
				{ selector: 'TSEnumDeclaration', message: 'Use a union of string literals.' }
			]
		}
	},
	{
		files: ['*.config.{js,ts}'],
		rules: { 'no-restricted-syntax': 'off' }
	}
);

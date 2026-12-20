import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import ts from 'typescript-eslint';

export default ts.config(
	{
		// The console and its journeys are packages of their own, with their own rules (console/).
		ignores: [
			'dist',
			'node_modules',
			'drizzle',
			'drizzle-notification-service',
			'drizzle-platform',
			'console'
		]
	},
	js.configs.recommended,
	...ts.configs.recommended,
	prettier,
	{
		languageOptions: {
			globals: { ...globals.node }
		},
		rules: {
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
			],
			'@typescript-eslint/explicit-module-boundary-types': 'error',
			'@typescript-eslint/no-explicit-any': 'error',
			'no-console': 'error',
			'no-restricted-syntax': [
				'error',
				{ selector: 'ExportDefaultDeclaration', message: 'Use named exports.' },
				{
					selector: 'TSEnumDeclaration',
					message: 'Use a union of string literals.'
				}
			],
			eqeqeq: ['error', 'always']
		}
	},
	{
		files: ['eslint.config.js', '*.config.ts'],
		rules: { 'no-restricted-syntax': 'off' }
	}
);

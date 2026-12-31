import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import ts from 'typescript-eslint';

const ROOT_RESTRICTED_SYNTAX = [
	{ selector: 'ExportDefaultDeclaration', message: 'Use named exports.' },
	{
		selector: 'TSEnumDeclaration',
		message: 'Use a union of string literals.'
	}
];

// The platform's changes that record nothing, or record the command line. The console's API makes
// every change as its caller, the person who signed in, through the `...As` change that records it
// with them as its author (src/platform/trace/changes.ts), so that none of these is for it. A
// module is matched by its path's end, so that `./../bridges/creation.js` is
// `../bridges/creation.js` all the same.
const UNAUTHORED_CHANGES = [
	{
		regex: String.raw`(^|/)bridges/creation(\.js)?$`,
		importNames: ['createBridge'],
		message: 'Use createBridgeAs, which records the change with its author.'
	},
	{
		regex: String.raw`(^|/)bridges/deletion(\.js)?$`,
		importNames: ['deleteBridge'],
		message: 'Use deleteBridgeAs, which records the change with its author.'
	},
	{
		regex: String.raw`(^|/)bridges/tenants-and-allowlist(\.js)?$`,
		importNames: ['changeTenantsOrAllowlist'],
		message: 'Use changeTenantsOrAllowlistAs, which records the change with its author.'
	},
	{
		regex: String.raw`(^|/)bridges/language(\.js)?$`,
		importNames: ['changeLanguage'],
		message: 'Use changeLanguageAs, which records the change with its author.'
	},
	{
		regex: String.raw`(^|/)bridges/file-urls(\.js)?$`,
		importNames: ['changeFileUrls'],
		message: 'Use changeFileUrlsAs, which records the change with its author.'
	},
	{
		regex: String.raw`(^|/)bridges/homeserver-address(\.js)?$`,
		importNames: ['changeHomeserverUrl'],
		message: 'Use changeHomeserverUrlAs, which records the change with its author.'
	},
	{
		regex: String.raw`(^|/)agreement/record(\.js)?$`,
		importNames: ['recordAgreement'],
		message: 'Use recordAgreementAs, which records the change with its author.'
	},
	{
		regex: String.raw`(^|/)trace/recording(\.js)?$`,
		importNames: ['COMMAND_LINE'],
		message: "The console's changes are the signed-in person's, never the command line's."
	}
];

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
			'no-restricted-syntax': ['error', ...ROOT_RESTRICTED_SYNTAX],
			eqeqeq: ['error', 'always']
		}
	},
	{
		// Every file of the platform's API for people, the console's and each other application's:
		// none makes a change that has no author, and none imports what the rule cannot read at the
		// top of the file.
		files: ['src/platform/console/**/*.ts', 'src/platform/applications/**/*.ts'],
		rules: {
			'@typescript-eslint/no-restricted-imports': ['error', { patterns: UNAUTHORED_CHANGES }],
			'no-restricted-syntax': [
				'error',
				...ROOT_RESTRICTED_SYNTAX,
				{
					selector: 'ImportExpression',
					message:
						'Import at the top of the file, where the console guard reads it (console/README.md).'
				}
			]
		}
	},
	{
		// A route of the platform's API for people reaches the platform through `context.platform`
		// alone: its reads change nothing, and each of its changes takes the request, makes the change
		// as the person who sent it and records it in the trace with them as its author. A route that
		// imported the platform's own modules could make a change that has none (console/README.md). A
		// module that climbs out of its folder is any whose path holds a `..`. Types are free.
		files: ['src/platform/console/**/*-routes.ts', 'src/platform/applications/**/*-routes.ts'],
		rules: {
			'@typescript-eslint/no-restricted-imports': [
				'error',
				{
					patterns: [
						...UNAUTHORED_CHANGES,
						{
							// Any such module but three. Two tell an error: the one that words it for a log, and the
							// directory's client, whose error class a route tells a failed read by; the client reads
							// the directory and changes nothing of the platform. The third is the organization's
							// scope, in the console's folder, which an application's route reads as the console's
							// own do: it tells the organization a request names and is no door to the platform.
							regex: String.raw`^(?!\.\./\.\./infra/errors\.js$|\.\./directory/ldap-rest\.js$|\.\./console/organization-scope\.js$)(?:.*/)?\.\.(?:/|$)`,
							allowTypeImports: true,
							message:
								'A route reaches the platform through context.platform: add a read to ConsoleReads or a change to ConsoleChanges (console/README.md).'
						}
					]
				}
			]
		}
	},
	{
		files: ['eslint.config.js', '*.config.ts'],
		rules: { 'no-restricted-syntax': 'off' }
	}
);

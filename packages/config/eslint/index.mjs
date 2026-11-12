/**
 * Shared ESLint flat config presets.
 *
 * Usage (apps/api/eslint.config.mjs):
 *   import { nest } from '@samail/config/eslint';
 *   export default nest({ tsconfigRootDir: import.meta.dirname });
 *
 * Type-aware linting is intentionally not enabled: Next.js emits generated
 * declarations that are not part of any tsconfig project, and the value of
 * `no-floating-promises` is covered by unit/integration tests here. Type
 * correctness is enforced separately by `pnpm typecheck`.
 */
import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const DEFAULT_IGNORES = [
  '**/node_modules/**',
  '**/dist/**',
  '**/.next/**',
  '**/coverage/**',
  '**/*.d.ts',
  '**/.turbo/**',
  '**/prisma/migrations/**',
  '**/next-env.d.ts',
];

const TYPESCRIPT_FILES = ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'];

/**
 * @param {{ ignores?: string[], tsconfigRootDir?: string, globals?: Record<string, unknown> }} [options]
 * @returns {import('eslint').Linter.Config[]}
 */
export function base(options = {}) {
  const { ignores = [], tsconfigRootDir, globals: extraGlobals = {} } = options;

  return tseslint.config(
    { ignores: [...DEFAULT_IGNORES, ...ignores] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
      files: TYPESCRIPT_FILES,
      languageOptions: {
        parser: tseslint.parser,
        ecmaVersion: 2023,
        sourceType: 'module',
        ...(tsconfigRootDir ? { parserOptions: { tsconfigRootDir } } : {}),
        globals: {
          ...globals.node,
          ...extraGlobals,
        },
      },
      rules: {
        'no-console': ['warn', { allow: ['warn', 'error'] }],
        eqeqeq: ['error', 'smart'],
        'prefer-const': 'error',
        'object-shorthand': 'error',
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/no-unused-vars': [
          'error',
          {
            argsIgnorePattern: '^_',
            varsIgnorePattern: '^_',
            caughtErrorsIgnorePattern: '^_',
            ignoreRestSiblings: true,
          },
        ],
        '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
        '@typescript-eslint/no-empty-object-type': [
          'error',
          { allowInterfaces: 'with-single-extends' },
        ],
      },
    },
    {
      files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
      languageOptions: {
        ecmaVersion: 2023,
        sourceType: 'module',
        globals: { ...globals.node },
      },
      rules: {
        'no-console': 'off',
        // These files are CommonJS by definition (jest configs, scripts); require
        // is the only import form available to them.
        '@typescript-eslint/no-require-imports': 'off',
      },
    },
    prettier,
  );
}

/**
 * Preset for NestJS services (Node, CommonJS, decorators).
 * @param {{ ignores?: string[], tsconfigRootDir?: string }} [options]
 */
export function nest(options = {}) {
  return base(options);
}

/**
 * Preset for Next.js apps (browser + server globals, Next and React hooks rules).
 * @param {{ ignores?: string[], tsconfigRootDir?: string, rootDir?: string }} [options]
 */
export function nextApp(options = {}) {
  const { rootDir = '.', ...rest } = options;

  return [
    ...base(rest),
    {
      files: TYPESCRIPT_FILES,
      plugins: {
        '@next/next': nextPlugin,
        'react-hooks': reactHooks,
      },
      languageOptions: {
        globals: {
          ...globals.browser,
          ...globals.node,
        },
      },
      settings: {
        next: { rootDir },
      },
      rules: {
        ...nextPlugin.configs.recommended.rules,
        ...nextPlugin.configs['core-web-vitals'].rules,
        ...reactHooks.configs.recommended.rules,
      },
    },
    {
      files: ['**/*.config.{ts,mts,js,mjs}', '**/next-env.d.ts'],
      rules: {
        '@typescript-eslint/no-require-imports': 'off',
      },
    },
  ];
}

export default base;

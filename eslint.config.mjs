import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/.next/**', '**/node_modules/**', '**/next-env.d.ts', 'coverage/**', 'playwright-report/**', 'test-results/**'],
  },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/ban-ts-comment': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      'no-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    files: ['apps/*/**/*.{ts,tsx}'],
    plugins: { '@next/next': nextPlugin, 'react-hooks': reactHooks },
    settings: { next: { rootDir: ['apps/web/', 'apps/target/'] } },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
      ...reactHooks.configs.recommended.rules,
      '@next/next/no-html-link-for-pages': 'off',
    },
  },
  {
    // docs/02: the web runtime never imports the target's implementation or its answers.
    files: ['apps/web/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(@rulezero/target|apps/target|(^|/)\\.\\./target/|fixtures/hidden-challenges)',
              message: 'RuleZero must not import LegacyMart code or challenge answers.',
            },
          ],
        },
      ],
    },
  },
  {
    // The browser bundle: no server module and no Node module may reach it. Shapes both sides need
    // live in src/shared. scripts/verify-client-bundle.mjs checks the built output.
    files: ['apps/web/src/client/**/*.{ts,tsx}', 'apps/web/src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)server(/|$)|^server-only$|^node:',
              message: 'Client and shared code must not import server or Node modules.',
            },
            {
              regex: '(@rulezero/target|apps/target|(^|/)\\.\\./target/|fixtures/hidden-challenges)',
              message: 'RuleZero must not import LegacyMart code or challenge answers.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: {
      globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly', fetch: 'readonly', AbortSignal: 'readonly', URL: 'readonly', Response: 'readonly' },
    },
  },
);

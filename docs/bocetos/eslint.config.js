import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'designs/'] },
  js.configs.recommended,
  {
    files: ['build.mjs', 'test/**/*.mjs', 'eslint.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['src/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      eqeqeq: 'error',
    },
  },
];

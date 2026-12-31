import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'out/', 'dist/', 'dist-version-vieja/'] },
  js.configs.recommended,
  {
    files: ['src/main/**/*.js', 'test/**/*.js', 'herramientas/**/*.js', 'eslint.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['src/preload/**/*.cjs', 'scripts/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
  },
  {
    files: ['src/renderer/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: [
      'test/e2e/**/*.js',
      'test/packaged/**/*.js',
      'test/printer/**/*.js',
      'test/installer/**/*.js',
      'herramientas/prueba-larga/**/*.js',
      'herramientas/manual/**/*.js',
    ],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'off',
      eqeqeq: 'error',
    },
  },
];

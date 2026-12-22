import tseslint from 'typescript-eslint';
export default [
  { ignores: ['**/dist/**', 'coverage/**', 'runs/**', 'fixtures/**'] },
  ...tseslint.configs.recommended,
];

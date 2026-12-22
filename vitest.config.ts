import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: [
      'packages/**/test/**/*.test.ts',
      'packages/**/test/**/*.test.mjs',
    ],
    coverage: {
      reporter: ['text', 'lcov'],
      include: [
        'packages/*/src/**/*.{ts,tsx}',
        'packages/hq/scripts/export-archive.mjs',
      ],
    },
  },
});

import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // these need Hugo, and run with `npm run test:hugo`
    exclude: [...configDefaults.exclude, 'test/hugo/**'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reportsDirectory: '.build/coverage',
      reporter: ['text-summary', 'cobertura', 'lcov'],
      // measured coverage, floored; a drop fails test:coverage and so
      // the PR (ADR 0006)
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
});

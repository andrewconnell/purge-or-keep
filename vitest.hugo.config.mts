import { defineConfig } from 'vitest/config';

// The tests that run the real Hugo, kept out of `npm test` so that it
// passes on a machine without Hugo. No coverage: they check Hugo's
// output against the parser, which the unit tests cover.
export default defineConfig({
  test: {
    include: ['test/hugo/**/*.test.ts'],
    testTimeout: 60_000,
  },
});

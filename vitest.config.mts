import { defineConfig } from 'vitest/config';

/** Vitest's settings. */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
  },
});

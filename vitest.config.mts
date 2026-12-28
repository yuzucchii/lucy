import { defineConfig } from 'vitest/config';

/**
 * How long a test or a hook may take, in milliseconds: so long that only one that hangs runs into it. Many of them start
 * real programs, which take a multiple of their usual time while the machine is busy with something else.
 */
const PATIENCE_MS = 120_000;

/** Vitest's settings. */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/patientWaits.ts'],
    testTimeout: PATIENCE_MS,
    hookTimeout: PATIENCE_MS,
  },
});

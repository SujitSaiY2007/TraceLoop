import { defineConfig } from 'vitest/config';

// Root test run: TraceLoop's own engine and Action tests. Every test name carries
// the ID of the promise it proves (see requirements.md), so TraceLoop can check itself.
export default defineConfig({
  test: {
    include: ['packages/engine/test/**/*.test.ts', 'packages/action/test/**/*.test.ts', 'packages/init/test/**/*.test.ts'],
    passWithNoTests: true,
  },
});

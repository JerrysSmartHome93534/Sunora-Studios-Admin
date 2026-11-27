import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['apps/*/src/**/*.test.ts', 'packages/*/test/**/*.test.ts', 'workers/*/test/**/*.test.ts', 'tools/test/**/*.test.ts', 'database/**/*.test.ts'],
    environment: 'node',
  },
});

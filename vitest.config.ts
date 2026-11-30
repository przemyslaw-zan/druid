import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        // Fast tests with no browser: schemas, page readers, storage, API routes, controller logic.
        test: {
          name: 'unit',
          environment: 'node',
          include: ['packages/shared/src/**/*.test.ts', 'packages/server/src/**/*.test.ts'],
        },
      },
      {
        // Real Microsoft Edge and the full server, against a fake copy of plemiona.pl.
        test: {
          name: 'integration',
          environment: 'node',
          include: ['packages/server/test/**/*.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
          fileParallelism: false,
        },
      },
      {
        // React components and UI logic in jsdom.
        extends: './packages/ui/vite.config.ts',
        test: {
          name: 'ui',
          root: './packages/ui',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          setupFiles: ['./src/test/setup.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.{ts,tsx}'],
      exclude: [
        '**/*.test.{ts,tsx}',
        '**/test/**',
        'packages/*/src/main.{ts,tsx}',
        'packages/server/src/dev.ts',
      ],
      reporter: ['text-summary', 'html'],
    },
  },
});

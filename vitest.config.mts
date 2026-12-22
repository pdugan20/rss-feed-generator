import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['**/__tests__/**/*.ts', '**/*.test.ts'],
    exclude: [...configDefaults.exclude, '**/dist/**'],
    coverage: {
      provider: 'istanbul',
      include: ['lib/**/*.ts', 'server.ts'],
      reporter: ['text', 'json', 'lcov', 'clover'],
    },
  },
});

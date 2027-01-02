import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Vite supplies '/' by default, but feed discovery links require an absolute URL.
    env: { BASE_URL: 'http://localhost:3000' },
    include: ['**/__tests__/**/*.ts', '**/*.test.ts'],
    exclude: [...configDefaults.exclude, '**/dist/**'],
    coverage: {
      provider: 'istanbul',
      include: ['lib/**/*.ts', 'server.ts'],
      reporter: ['text', 'json', 'lcov', 'clover'],
    },
  },
});

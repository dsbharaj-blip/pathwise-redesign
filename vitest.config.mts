import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    exclude: process.env.STRESS
      ? ['**/node_modules/**', '**/.git/**', 'tests/e2e/**']
      : ['**/node_modules/**', '**/.git/**', 'tests/e2e/**', 'tests/stress/**'],
  },
})

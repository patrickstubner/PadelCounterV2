import { defineConfig } from '@rstest/core';

export default defineConfig({
  testEnvironment: 'node',
  include: ['src/**/*.test.ts'],
  exclude: ['src/**/*.worker.test.ts', '**/node_modules/**', '**/dist/**'],
});

import { readFileSync } from 'node:fs';
import { pluginReact } from '@rsbuild/plugin-react';
import { defineConfig } from '@rstest/core';

const appVersion = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;

export default defineConfig({
  plugins: [pluginReact()],
  source: {
    define: {
      'import.meta.env.APP_VERSION': JSON.stringify(appVersion),
      'import.meta.env.PUBLIC_API_URL': JSON.stringify(''),
      // Vitest treated the test run as a development build. Live tests use this
      // flag to read the in-memory API override (__PADEL_TEST_API__).
      'import.meta.env.DEV': JSON.stringify(true),
      'import.meta.env.PROD': JSON.stringify(false),
      'import.meta.env.MODE': JSON.stringify('test'),
    },
  },
  testEnvironment: 'node',
  include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  setupFiles: ['./rstest.setup.ts'],
});

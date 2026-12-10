import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
const port = 3100;
const origin = 'http://localhost:' + port;

export default defineConfig({
  testDir: './tests',
  timeout: 30000,
  use: {
    baseURL: origin,
    trace: 'retain-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : undefined
  },
  webServer: {
    command: `npm run ${process.env.TEST_PRODUCTION === 'true' ? 'start' : 'dev'} -- --port ${port}`,
    url: origin + '/api/health',
    env: { APP_ORIGIN: origin, COOKIE_SECURE: 'false', DEMO_PREVIEW: 'true', NEXT_TELEMETRY_DISABLED: '1' },
    timeout: 90000
  }
});

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

// One heavy suite at a time on this machine: the runner must hold the shared lock. Workers inherit it.
if (process.env.TEST_WORKER_INDEX === undefined && !process.argv.includes('--list')) {
  const heavyRun = fileURLToPath(new URL('../../.agents/scripts/heavy-run.mjs', import.meta.url))
  if (spawnSync(process.execPath, [heavyRun, 'inside'], { windowsHide: true }).status !== 0) {
    throw new Error('Playwright must run through the heavy test queue: use `npm --prefix tests/e2e test -- <args>` or `scripts/local.ps1 e2e`.')
  }
}

const composeMode = process.env.NOTEFLOW_E2E_MODE === 'compose'
const backendOrigin = process.env.NOTEFLOW_E2E_BACKEND_ORIGIN || (composeMode ? 'http://127.0.0.1:8001' : 'http://127.0.0.1:8000')
const frontendOrigin = process.env.NOTEFLOW_E2E_FRONTEND_ORIGIN || 'http://127.0.0.1:4173'
const frontendUrl = new URL(frontendOrigin)
if (frontendUrl.hostname !== '127.0.0.1' || frontendUrl.protocol !== 'http:' || !/^\d+$/.test(frontendUrl.port)) {
  throw new Error('E2E frontend origin must be an HTTP loopback URL with an explicit port.')
}
const frontendPort = Number(frontendUrl.port)

export default defineConfig({
  testDir: '.',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  testIgnore: ['**/helpers/php-runtime.test.ts', '**/helpers/db-helper-guard.test.ts'],
  use: {
    baseURL: frontendOrigin,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'laptop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        timezoneId: 'America/Los_Angeles',
      },
    },
    {
      name: 'phone',
      use: { ...devices['Pixel 5'], viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Tokyo' },
    },
  ],
  webServer: [
    ...(composeMode
      ? []
      : [{
        command: 'php artisan serve --host=127.0.0.1 --port=8000',
        cwd: '../../backend',
        port: 8000,
        reuseExistingServer: false,
        timeout: 120_000,
        env: {
          ...process.env,
          APP_ENV: 'testing',
          CACHE_STORE: 'array',
          CACHE_DRIVER: 'array',
          DB_CONNECTION: 'pgsql',
          DB_HOST: process.env.DB_HOST || '127.0.0.1',
          DB_PORT: process.env.DB_PORT || '55414',
          DB_DATABASE: 'noteflow_test',
          DB_USERNAME: process.env.DB_USERNAME || 'noteflow',
          DB_PASSWORD: process.env.DB_PASSWORD || 'noteflow',
          DB_URL: '',
        },
      }]),
    {
      command: `npm run build && npm run preview -- --host 127.0.0.1 --port ${frontendPort} --strictPort`,
      cwd: '../../frontend',
      port: frontendPort,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...process.env,
        VITE_BACKEND_ORIGIN: backendOrigin,
      },
    },
  ],
})

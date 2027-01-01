import { defineConfig, devices } from '@playwright/test'

/**
 * Runs the built app against Django with a database of its own, which is deleted afterwards.
 * PYTHON is the interpreter with the backend's packages.
 */
const python = process.env.PYTHON ?? '../backend/.venv/bin/python'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: `${python} ../backend/manage.py testserver e2e/empty.json --noinput --addrport 8011`,
      url: 'http://127.0.0.1:8011/api/auth/csrf/',
      env: { CSRF_TRUSTED_ORIGINS: 'http://localhost:4173', SIGN_UPS_PER_ADDRESS: '100000' },
      // Django insists on a fixture, so it gets an empty one.
      // Ctrl+C, so that Django can delete its test database.
      gracefulShutdown: { signal: 'SIGINT', timeout: 5000 },
    },
    {
      command: 'npm run build && npm run preview -- --port 4173 --strictPort',
      url: 'http://localhost:4173',
      env: { BACKEND_URL: 'http://127.0.0.1:8011' },
    },
  ],
})

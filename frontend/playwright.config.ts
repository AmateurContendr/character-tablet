import { defineConfig, devices } from '@playwright/test';

// Smoke tests run against the production build (`npm run build` first) served by `vite preview`, talking to a
// real FastAPI back end on a throwaway database seeded with the sample campaign, with DM_EMAIL as its Admin. AUTH_EXPOSE_LINKS lets the tests
// read sign-in links from the API instead of an inbox; never set it on a real server.
const API_PORT = 8765;
const WEB_PORT = 4174;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'off' },
  webServer: [
    {
      command: `rm -rf .e2e-data && CAMPAIGN_DATA_DIR=.e2e-data uv run python -m app.seed --reset && CAMPAIGN_DATA_DIR=.e2e-data PUBLIC_URL=http://localhost:${WEB_PORT} uv run python -m app.accounts link dm@example.com && CAMPAIGN_DATA_DIR=.e2e-data uv run python -m app.accounts admin dm@example.com && CAMPAIGN_DATA_DIR=.e2e-data FRONTEND_DIST=/nonexistent AUTH_EXPOSE_LINKS=true AUTH_MAX_LINKS=1000 DRAGON_TABLET_SKIP_DOTENV=1 uv run uvicorn app.main:app --port ${API_PORT}`,
      cwd: '../backend',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx vite preview --port ${WEB_PORT} --strictPort`,
      env: { API_TARGET: `http://127.0.0.1:${API_PORT}` },
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
});

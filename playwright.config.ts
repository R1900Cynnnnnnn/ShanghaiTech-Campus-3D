import { defineConfig } from '@playwright/test';

const useSwiftShader = process.env.PW_USE_SWIFTSHADER === '1';
const channel = process.env.PW_CHANNEL || 'chrome';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60000,
  expect: {
    timeout: 15000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4180',
    headless: true,
    channel,
    viewport: { width: 1280, height: 720 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: {
      args: [
        '--use-gl=angle',
        useSwiftShader ? '--use-angle=swiftshader' : '--use-angle=d3d11',
        ...(useSwiftShader ? [] : ['--force_high_performance_gpu']),
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  webServer: {
    command: 'npx vite preview --port 4180 --strictPort',
    url: 'http://localhost:4180',
    reuseExistingServer: false,
    timeout: 30000,
  },
});

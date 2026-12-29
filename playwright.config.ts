import { defineConfig, devices } from '@playwright/test';

/** Testa a loja completa, já rodando no Docker. Não importa qual API está por trás. */
export default defineConfig({
  testDir: 'e2e',
  // O estoque e o cenário do gateway são compartilhados entre os testes.
  workers: 1,
  timeout: 30_000,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_URL ?? 'http://localhost:8088',
    actionTimeout: 8_000,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'android', use: { ...devices['Pixel 7'] } },
    { name: 'iphone', use: { ...devices['iPhone 14'] } },
  ],
});

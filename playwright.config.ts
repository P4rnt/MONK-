import { defineConfig, devices } from "@playwright/test";
import { readIsolatedE2eEnv } from "./scripts/e2e-env.mjs";

Object.assign(process.env, readIsolatedE2eEnv());
const liveBaseUrl = process.env.MONK_BASE_URL;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: liveBaseUrl || "http://127.0.0.1:4173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    serviceWorkers: "block"
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } }
  ],
  ...(liveBaseUrl ? {} : {
    webServer: {
      command: "npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --outDir .e2e-dist",
      url: "http://127.0.0.1:4173",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000
    }
  })
});

import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:5173";

export default defineConfig({
  testDir: "./tests",
  workers: 3,
  testMatch: "**/*.e2e.ts",
  use: { baseURL, channel: "chrome" },
  webServer: { command: "npm run dev", url: baseURL },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { viewport: { width: 360, height: 780 } } },
  ],
});

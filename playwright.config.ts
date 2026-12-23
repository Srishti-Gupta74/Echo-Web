import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:5173";

export default defineConfig({
  testDir: "./tests",
  workers: 3,
  testMatch: "**/*.e2e.ts",
  use: { baseURL, channel: "chrome" },
  webServer:
    process.env.ECHO_RUNNING === "1"
      ? []
      : [
          { command: "npm run dev:organizer", url: `${baseURL}/session.json` },
          { command: "npm run dev:venue", url: "http://127.0.0.1:5174/publication.json" },
          {
            command: "node scripts/serve.mjs riverside",
            url: "http://127.0.0.1:5175/publication.json",
          },
        ],
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { viewport: { width: 360, height: 780 } } },
  ],
});

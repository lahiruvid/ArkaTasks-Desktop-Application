import { defineConfig } from "@playwright/test";

/** The whole way from Krossbooking to the phone. See `whole/stack.ts`. */
export default defineConfig({
  testDir: "./whole",
  forbidOnly: !!process.env.CI,
  workers: 1,
  timeout: 120_000,
  reporter: "list",
  use: {
    baseURL: "http://localhost:4181",
    viewport: { width: 390, height: 844 },
    channel: "chromium",
    timezoneId: "Asia/Colombo",
    trace: "retain-on-failure",
  },
  webServer: {
    command:
      "npx vite build --mode test --outDir out-whole && npx vite preview --mode test --outDir out-whole --port 4181 --strictPort",
    url: "http://localhost:4181/",
    reuseExistingServer: !process.env.CI,
  },
});

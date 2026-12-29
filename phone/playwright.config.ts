import { defineConfig } from "@playwright/test";

/** Against the real build. Supabase, Google and the push service are faked. */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 2,
  reporter: "list",
  use: {
    baseURL: "http://localhost:4180",
    viewport: { width: 390, height: 844 },
    // The small headless browser cannot show notifications.
    channel: "chromium",
    // The page must not depend on the clock of the phone.
    timezoneId: "Asia/Colombo",
    trace: "retain-on-failure",
  },
  webServer: {
    command:
      "npx vite build --mode test && npx vite preview --mode test --port 4180 --strictPort",
    url: "http://localhost:4180/",
    reuseExistingServer: !process.env.CI,
  },
});

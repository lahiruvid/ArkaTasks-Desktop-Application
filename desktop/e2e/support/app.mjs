// The real desktop app, on the computer that runs the tests.
export const DesktopApp =
  process.platform === "win32"
    ? (await import("./windows-app.mjs")).WindowsApp
    : (await import("./webdriver-app.mjs")).WebDriverApp;

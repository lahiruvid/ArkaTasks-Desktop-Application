// Starts the real desktop app on Windows and drives its window through the debugging port of
// WebView2. Playwright comes from the front end's packages.
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { AppWindow } from "./window.mjs";

const PORT = 4461;
const { chromium } = createRequire(
  new URL("../../../frontend/package.json", import.meta.url),
)("@playwright/test");

/** The script as a function body, as in WebDriver: with `arguments` and `return`. */
const call = (script, args) =>
  `(function () { ${script} }).apply(null, ${JSON.stringify(args)})`;

export class WindowsApp extends AppWindow {
  constructor({ binary, krossbooking }) {
    super();
    this.binary = binary;
    // Windows chooses the folder by the name of the app.
    const identifier = `com.arkatasks.e2e.p${process.pid}`;
    this.data = join(process.env.LOCALAPPDATA, identifier);
    this.env = {
      ...process.env,
      ARKATASKS_E2E_IDENTIFIER: identifier,
      ARKATASKS_E2E_KROSSBOOKING: krossbooking,
      ARKATASKS_E2E_DEBUGGING_PORT: String(PORT),
    };
  }

  async open() {
    this.process = spawn(this.binary, { env: this.env, stdio: "inherit" });
    this.browser = await this.waitFor(
      "the app's window",
      () => chromium.connectOverCDP(`http://127.0.0.1:${PORT}`),
      60,
    );
    this.page = await this.waitFor("the app's page", async () =>
      this.browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((page) => /tauri\.localhost/.test(page.url())),
    );
  }

  #isRunning() {
    const name = basename(this.binary);
    return execFileSync("tasklist", ["/FI", `IMAGENAME eq ${name}`], {
      encoding: "utf8",
    }).includes(name.slice(0, 20));
  }

  /** Closes the window as the X does, and waits until the app has ended. */
  async close() {
    await this.browser.close();
    execFileSync("taskkill", ["/PID", String(this.process.pid)]);
    await this.waitFor("the app to end", async () => !this.#isRunning());
  }

  stop() {
    if (this.#isRunning())
      execFileSync("taskkill", ["/F", "/T", "/IM", basename(this.binary)]);
  }

  run(script, ...args) {
    return this.page.evaluate(call(script, args));
  }

  async find(script, ...args) {
    return (await this.page.evaluateHandle(call(script, args))).asElement();
  }

  press = (element) => element.click();

  async fill(element, value) {
    await element.fill("");
    await element.focus();
    await this.page.keyboard.type(value);
  }

  screenshot = () => this.page.screenshot();
}

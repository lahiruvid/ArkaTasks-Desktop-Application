// Starts the real desktop app through WebKitWebDriver (Linux) and drives its window with
// plain WebDriver calls. No extra packages.
import { execFileSync, spawn } from "node:child_process";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { AppWindow } from "./window.mjs";

const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";
const PORT = 4460;

export class WebDriverApp extends AppWindow {
  constructor({ binary, home, krossbooking }) {
    super();
    this.binary = binary;
    this.data = join(home, "share", "com.arkatasks.desktop");
    this.driver = spawn("WebKitWebDriver", [`--port=${PORT}`], {
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        ...process.env,
        TAURI_AUTOMATION: "true",
        TAURI_WEBVIEW_AUTOMATION: "true",
        HOME: home,
        XDG_DATA_HOME: `${home}/share`,
        XDG_CONFIG_HOME: `${home}/config`,
        XDG_CACHE_HOME: `${home}/cache`,
        ARKATASKS_E2E_KROSSBOOKING: krossbooking,
      },
    });
  }

  async #send(method, path, body) {
    const reply = await fetch(`http://127.0.0.1:${PORT}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const { value } = await reply.json();
    if (!reply.ok) throw new Error(`${value.error}: ${value.message}`);
    return value;
  }

  async open() {
    for (let i = 0; ; i++) {
      try {
        await this.#send("GET", "/status");
        break;
      } catch (error) {
        if (i > 50) throw error;
        await sleep(100);
      }
    }
    const { sessionId } = await this.#send("POST", "/session", {
      capabilities: {
        alwaysMatch: { "webkitgtk:browserOptions": { binary: this.binary } },
      },
    });
    this.session = `/session/${sessionId}`;
  }

  /** Closes the window and waits until the app has ended: only one copy may run. */
  async close() {
    await this.#send("DELETE", this.session);
    const name = basename(this.binary).slice(0, 15); // as Linux keeps it
    await this.waitFor("the app to end", async () => {
      const running = execFileSync("ps", ["-e", "-o", "stat=", "-o", "comm="], {
        encoding: "utf8",
      });
      return !running.split("\n").some((line) => line.endsWith(` ${name}`));
    });
  }

  stop() {
    this.driver.kill();
  }

  /** A click or key press. A dialog that is still sliding open refuses it for a moment. */
  async #act(path, body) {
    for (let tries = 0; ; tries++) {
      try {
        return await this.#send("POST", path, body);
      } catch (error) {
        if (tries > 20 || !/not interactable|intercepted/.test(error.message))
          throw error;
        await sleep(100);
      }
    }
  }

  run(script, ...args) {
    return this.#send("POST", `${this.session}/execute/sync`, { script, args });
  }

  find(script, ...args) {
    return this.run(script, ...args);
  }

  async press(element) {
    await this.run("arguments[0].scrollIntoView({ block: 'center' })", element);
    await this.#act(`${this.session}/element/${element[ELEMENT]}/click`, {});
  }

  async fill(element, value) {
    const path = `${this.session}/element/${element[ELEMENT]}`;
    await this.#act(`${path}/clear`, {});
    await this.#act(`${path}/value`, { text: value });
  }

  async screenshot() {
    return Buffer.from(
      await this.#send("GET", `${this.session}/screenshot`),
      "base64",
    );
  }
}

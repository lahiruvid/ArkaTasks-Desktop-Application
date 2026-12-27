// Starts the real desktop app through WebKitWebDriver (Linux) and drives its window with
// plain WebDriver calls. No extra packages.
import { execFileSync, spawn } from "node:child_process";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";
const PORT = 4460;

export class DesktopApp {
  constructor({ binary, home, krossbooking }) {
    this.binary = binary;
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

  async screenshot() {
    return Buffer.from(
      await this.#send("GET", `${this.session}/screenshot`),
      "base64",
    );
  }

  async waitFor(what, check, seconds = 20) {
    const end = Date.now() + seconds * 1000;
    for (;;) {
      const found = await check().catch(() => null);
      if (found) return found;
      if (Date.now() > end)
        throw new Error(
          `waited ${seconds} s for: ${what}\n--- page ---\n${await this.text().catch(() => "no window")}`,
        );
      await sleep(150);
    }
  }

  text = () => this.run("return document.body.innerText");

  see(text, seconds) {
    return this.waitFor(
      `"${text}"`,
      async () => (await this.text()).includes(text),
      seconds,
    );
  }

  /** A visible, enabled button or link (inside `within`) with this exact name. */
  async click(label, within = "body") {
    const element = await this.waitFor(`button "${label}" in ${within}`, () =>
      this.run(
        `const area = [...document.querySelectorAll(arguments[1])].find((e) => e.offsetParent !== null || e === document.body || getComputedStyle(e).position === "fixed");
         return [...(area?.querySelectorAll("button, a, [role=option]") ?? [])].find((e) =>
           !e.disabled && e.offsetParent !== null &&
           (e.getAttribute("aria-label") ?? e.textContent).trim() === arguments[0]) ?? null;`,
        label,
        within,
      ),
    );
    await this.run("arguments[0].scrollIntoView({ block: 'center' })", element);
    await this.#act(`${this.session}/element/${element[ELEMENT]}/click`, {});
  }

  /** Types into the field with this label, as a person does. */
  async type(label, value) {
    const element = await this.waitFor(`field "${label}"`, () =>
      this.run(
        `return [...document.querySelectorAll("label")].find((l) => l.textContent.trim() === arguments[0])?.control ?? null`,
        label,
      ),
    );
    const path = `${this.session}/element/${element[ELEMENT]}`;
    await this.#act(`${path}/clear`, {});
    await this.#act(`${path}/value`, { text: value });
  }

  go(path) {
    return this.run("window.location.assign(arguments[0])", path);
  }
}

// What a test does with the app's window: read it, click and type as a person does. How that
// reaches the window is different on Linux and on Windows, see webdriver-app.mjs and
// windows-app.mjs.
import { setTimeout as sleep } from "node:timers/promises";

/**
 * A subclass has:
 * - `open()`, `close()`, `stop()`, `screenshot()` and `data`, the folder of the app's files
 * - `run(script, ...args)`: runs the script in the page and gives its result
 * - `find(script, ...args)`: the same for a script that returns an element, or null
 * - `press(element)` and `fill(element, value)`
 */
export class AppWindow {
  async waitFor(what, check, seconds = 20) {
    const end = Date.now() + seconds * 1000;
    for (;;) {
      const found = await check().catch(() => null);
      if (found) return found;
      if (Date.now() > end)
        throw new Error(
          `waited ${seconds} s for: ${what}\n--- page ---\n${await Promise.resolve()
            .then(() => this.text())
            .catch(() => "no window")}`,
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
      this.find(
        `const area = [...document.querySelectorAll(arguments[1])].find((e) => e.offsetParent !== null || e === document.body || getComputedStyle(e).position === "fixed");
         return [...(area?.querySelectorAll("button, a, [role=option]") ?? [])].find((e) =>
           !e.disabled && e.offsetParent !== null &&
           (e.getAttribute("aria-label") ?? e.textContent).trim() === arguments[0]) ?? null;`,
        label,
        within,
      ),
    );
    await this.press(element);
  }

  #field = (label) =>
    this.waitFor(`field "${label}"`, () =>
      this.find(
        `return [...document.querySelectorAll("label")].find((l) => l.textContent.trim() === arguments[0])?.control ?? null`,
        label,
      ),
    );

  /** Types into the field with this label, as a person does. */
  async type(label, value) {
    await this.fill(await this.#field(label), value);
  }

  /** Clicks the checkbox with this label. */
  async tick(label) {
    await this.press(await this.#field(label));
  }

  go(path) {
    return this.run("window.location.assign(arguments[0])", path);
  }
}

// What every test file needs: a database, the fake servers and the real app in front of them.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DesktopApp } from "./app.mjs";
import { Database } from "./database.mjs";
import { FakeKrossbooking } from "./fake-krossbooking.mjs";
import { FakeSentry } from "./fake-sentry.mjs";
import { FakeSupabase, PUBLISHABLE_KEY } from "./fake-supabase.mjs";

export const PASSWORD = "e2e-Secret-Pass-1";
export const OWNER = "owner@example.com";

/** Today in Italy plus `days`, as the app and as Krossbooking write it. */
export function day(days) {
  const iso = new Date(Date.now() + days * 86_400_000).toLocaleDateString(
    "en-CA",
    { timeZone: "Europe/Rome" },
  );
  return { iso, kb: iso.split("-").reverse().join("/") };
}

/** Parts of the settings page. */
export const KROSSBOOKING_SECTION = "#krossbooking";
export const accountCard = (name) => `li[aria-label="${name}"]`;

export class Stage {
  constructor() {
    this.home = mkdtempSync(join(tmpdir(), "arkatasks-e2e-"));
    this.database = new Database();
    this.database.sql(
      `INSERT INTO public.access_allowlist (email, role, display_name) VALUES ('${OWNER}', 'admin', 'Owner')`,
    );
    this.supabase = new FakeSupabase(this.database);
    this.krossbooking = new FakeKrossbooking(PASSWORD);
    this.sentry = new FakeSentry();
  }

  /** Starts the servers and then the app, which has no data yet. */
  async open() {
    await Promise.all([
      this.supabase.start(),
      this.krossbooking.start(),
      this.sentry.start(),
    ]);
    this.app = new DesktopApp({
      binary:
        process.env.ARKATASKS_BINARY ??
        fileURLToPath(
          new URL(
            "../../src-tauri/target/debug/arkatasks-desktop",
            import.meta.url,
          ),
        ),
      home: this.home,
      krossbooking: this.krossbooking.url,
    });
    mkdirSync(this.app.data, { recursive: true });
    writeFileSync(
      join(this.app.data, "connection.json"),
      JSON.stringify({
        // The update check goes to the fake server too, never to the real address.
        update_url: `${this.supabase.url}/latest.json`,
        sentry_dsn: this.sentry.dsn,
      }),
    );
    await this.app.open();
  }

  async close() {
    await this.app?.close().catch(() => undefined);
    this.app?.stop();
    this.supabase.stop();
    this.krossbooking.stop();
    this.sentry.stop();
    this.database.drop();
  }

  #saved(name) {
    return JSON.parse(
      this.database.sql(
        `SELECT coalesce(payload->'${name}', '[]') FROM public.app_state WHERE id = 'main'`,
      ),
    );
  }

  /** The owner's data in the cloud. */
  places = () => this.#saved("properties");
  jobs = () => this.#saved("jobs");
  count = (sql) => Number(this.database.sql(`SELECT count(*) FROM ${sql}`));

  async shot(name) {
    await sleep(400); // the window paints a little later than the page changes
    if (process.env.SHOTS)
      writeFileSync(
        join(process.env.SHOTS, `${name}.png`),
        await this.app.screenshot(),
      );
  }

  /** The page that the browser tab shows at the end of a sign-in. */
  tabSays = (text) =>
    this.app.waitFor(`the browser tab: ${text}`, async () =>
      readFileSync(join(this.app.data, "sign-in-tab.html"), "utf8").includes(
        text,
      ),
    );

  async connectToSupabase() {
    await this.app.see("Supabase project URL");
    await this.app.type("Supabase project URL", this.supabase.url);
    await this.app.type("Publishable (anon) key", PUBLISHABLE_KEY);
    await this.app.click("Connect");
    await this.app.see("Owner sign-in with Google");
  }

  async signIn() {
    this.supabase.email = OWNER;
    await this.app.click("Owner sign-in with Google");
    await this.app.see("Dashboard");
    await this.app.see("Schedule");
  }

  async openKrossbookingSettings() {
    await this.app.click("Settings");
    await this.app.click("Krossbooking", 'nav[aria-label="Settings sections"]');
  }

  /** Until the owner has to log in. */
  async addAccount(name, address) {
    await this.app.click("Add account", KROSSBOOKING_SECTION);
    if (name) await this.app.type("Name", name);
    await this.app.type("Krossbooking address", address);
    await this.app.click("Save and log in", KROSSBOOKING_SECTION);
    await this.app.see("Log in in the Krossbooking window.");
  }
}

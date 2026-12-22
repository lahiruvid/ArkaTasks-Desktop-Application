// The real app against fake servers: sign-in, logins, sync, errors, restart.
// See ../README.md for how to run it.
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DesktopApp } from "./support/app.mjs";
import { Database } from "./support/database.mjs";
import { FakeKrossbooking } from "./support/fake-krossbooking.mjs";
import { FakeSupabase, PUBLISHABLE_KEY } from "./support/fake-supabase.mjs";

const PASSWORD = "e2e-Secret-Pass-1";
const binary =
  process.env.ARKATASKS_BINARY ??
  fileURLToPath(
    new URL("../src-tauri/target/debug/arkatasks-desktop", import.meta.url),
  );
const home = mkdtempSync(join(tmpdir(), "arkatasks-e2e-"));

let database, supabase, krossbooking, app;

const place = (id, name, single, double) => ({
  id,
  name,
  size: null,
  beds: [
    { kind: "single", count: single },
    { kind: "double", count: double },
  ].filter((b) => b.count > 0),
});
const places = () =>
  JSON.parse(
    database.sql(
      "SELECT payload->'properties' FROM public.app_state WHERE id = 'main'",
    ),
  );
const jobsOf = (name) =>
  `public.app_state, jsonb_array_elements(payload->'jobs') job WHERE job->>'place_name' = '${name}'`;
const count = (sql) => Number(database.sql(`SELECT count(*) FROM ${sql}`));

async function shot(name) {
  await sleep(400); // the window paints a little later than the page changes
  if (process.env.SHOTS)
    writeFileSync(
      join(process.env.SHOTS, `${name}.png`),
      await app.screenshot(),
    );
}

before(async () => {
  database = new Database();
  database.sql(
    "INSERT INTO public.access_allowlist (email, role, display_name) VALUES ('owner@example.com', 'admin', 'Owner')",
  );
  database.sql(
    `UPDATE public.app_state SET payload = payload || '{"employees": [{"id": "e_anna", "name": "Anna Example", "phone": "390000000001", "color_code": "#0d9488", "archived": false}]}'`,
  );
  supabase = new FakeSupabase(database);
  krossbooking = new FakeKrossbooking();
  await Promise.all([supabase.start(), krossbooking.start()]);
  krossbooking.logins.set("demo-hotel/sync-user", PASSWORD);
  krossbooking.places.set("demo-hotel", [
    place("101", "Suite Uno", 1, 1),
    place("102", "Suite Due", 0, 2),
  ]);
  app = new DesktopApp({ binary, home, krossbooking: krossbooking.url });
  await app.open();
});

after(async () => {
  await app?.close().catch(() => undefined);
  app?.stop();
  supabase?.stop();
  krossbooking?.stop();
  database?.drop();
});

test("first start: connect to Supabase, then sign in with Google", async () => {
  await app.see("Supabase project URL");
  await app.type("Supabase project URL", supabase.url);
  await app.type("Publishable (anon) key", PUBLISHABLE_KEY);
  await app.click("Connect");
  await app.see("Owner sign-in with Google");
  await shot("1-sign-in");

  supabase.email = null;
  await app.click("Owner sign-in with Google");
  await app.see("The user cancelled");

  supabase.email = "stranger@example.com";
  await app.click("Owner sign-in with Google");
  await app.see("stranger@example.com");
  await shot("2-refused");
});

test("the owner gets in", async () => {
  supabase.email = "owner@example.com";
  await app.click("Owner sign-in with Google");
  await app.see("Dashboard");
  await app.see("Schedule");
  await shot("3-dashboard");
});

test("a wrong password is refused and saves nothing", async () => {
  await app.click("Settings");
  await app.see("No Krossbooking login yet");
  await app.click("Add login");
  await app.type("Label", "Main building");
  await app.type("Hotel ID", "demo-hotel");
  await app.type("Username", "sync-user");
  await app.type("Password", "wrong");
  await app.click("Test login", "[role=dialog]");
  await app.see("Krossbooking refused the hotel ID, username or password.");
  assert.equal(count("public.kb_accounts"), 0);
});

test("add a login, sync, and the places have the right beds", async () => {
  await app.type("Password", PASSWORD);
  await app.click("Test login", "[role=dialog]");
  await app.see("The login works.");
  await app.click("Save", "[role=dialog]");
  await app.see("Never synced");
  await app.click("Sync now", "li[aria-label='Main building']");
  await app.see("2 places found, 2 new, 0 renamed, 0 removed.");
  await shot("4-synced");

  await app.waitFor("places in the cloud", async () => places().length === 2);
  const beds = places()
    .map((p) => [p.name, p.single_beds, p.double_beds, p.external_key])
    .sort();
  assert.deepEqual(beds, [
    ["Suite Due", 0, 2, "kb:demo-hotel:102"],
    ["Suite Uno", 1, 1, "kb:demo-hotel:101"],
  ]);
  assert.match(krossbooking.requests[0].agent, /^ArkaTasks-Desktop\//);
});

test("the pages open by their own address and show the places", async () => {
  await app.go("/properties/");
  await app.see("Suite Due");
  await shot("5-properties");
  await app.go("/calendar/");
  await app.see("From Krossbooking (2)");
  await app.click("Assign Anna Example to Suite Uno");
  await app.see("1 of 2 places have cleaners");
  await app.waitFor(
    "the tick in the cloud",
    async () => count(jobsOf("Suite Uno")) === 1,
  );
  await shot("6-schedule");
});

test("WhatsApp messages open in the normal browser, not in the app window", async () => {
  await app.go("/");
  await app.see("Tomorrow");
  await app.waitFor("the Tomorrow button", () =>
    app.run(
      `const b = [...document.querySelectorAll("button[aria-pressed]")].find((e) => e.textContent.startsWith("Tomorrow")); b?.click(); return !!b;`,
    ),
  );
  await app.click("WhatsApp cleaners");
  await app.click("Send");
  const links = join(
    home,
    "share",
    "com.arkatasks.desktop",
    "opened-links.txt",
  );
  const opened = await app.waitFor("the opened link", async () =>
    readFileSync(links, "utf8"),
  );
  assert.match(opened, /^https:\/\/wa\.me\/390000000001\?text=/);
  assert.match(opened, /Suite(%20|\+)Uno/);
  await app.see("Dashboard");
});

test("when Krossbooking is down, nothing changes and the owner sees why", async () => {
  krossbooking.down = true;
  const before = JSON.stringify(places());
  await app.go("/settings/");
  await app.click("Sync now", "li[aria-label='Main building']");
  await app.see("Krossbooking has a problem right now (HTTP 503)");
  assert.equal(JSON.stringify(places()), before);
  assert.equal(count("public.kb_properties WHERE NOT removed"), 2);
  assert.ok(count("public.sync_log WHERE error IS NOT NULL") > 0);
  await shot("7-down");
  krossbooking.down = false;
});

test("rename and removal arrive with the next sync", async () => {
  krossbooking.places.set("demo-hotel", [place("101", "Suite Uno Bis", 2, 1)]);
  await app.click("Sync now", "li[aria-label='Main building']");
  await app.see("1 place found, 0 new, 1 renamed, 1 removed.");
  await app.waitFor("the change in the cloud", async () =>
    places().some((p) => p.name === "Suite Uno Bis" && p.single_beds === 2),
  );
  assert.equal(count(jobsOf("Suite Uno Bis")), 1, "tomorrow's job is kept");
  const gone = places().find((p) => p.name === "Suite Due");
  assert.equal(gone.archived, true);
  assert.equal(gone.external_removed, true);
});

test("after a restart the owner is still signed in, and the app syncs by itself", async () => {
  await app.close();
  krossbooking.places.get("demo-hotel").push(place("103", "Suite Tre", 3, 0));
  await app.open();
  await app.see("Dashboard");
  await app.waitFor("the new place in the cloud", async () =>
    places().some((p) => p.name === "Suite Tre" && p.single_beds === 3),
  );
  assert.equal(places().length, 3);
  assert.equal(count("public.app_heartbeat"), 1);
});

test("the password is in no file, no request to Supabase and no web storage", async () => {
  const stored = await app.run(
    "return JSON.stringify([{ ...localStorage }, { ...sessionStorage }])",
  );
  assert.ok(!stored.includes(PASSWORD));
  assert.ok(!supabase.bodies.some((b) => b.includes(PASSWORD)));
  const files = readdirSync(home, { recursive: true })
    .map((f) => join(home, f))
    .filter((f) => statSync(f, { throwIfNoEntry: false })?.isFile());
  assert.ok(files.some((f) => f.endsWith("connection.json")));
  assert.ok(
    files.some((f) => /\.log/.test(f)),
    "there is a log file",
  );
  let read = 0;
  for (const file of files) {
    let content;
    try {
      content = readFileSync(file);
    } catch (error) {
      if (error.code === "ENOENT") continue; // a temporary file of the web view
      throw error;
    }
    read += 1;
    assert.ok(!content.includes(PASSWORD), `password found in ${file}`);
  }
  assert.ok(read > 5, `only ${read} files could be read`);
});

test("removing the login archives its places and forgets the password", async () => {
  await app.go("/settings/");
  await app.click("Remove", "li[aria-label='Main building']");
  await app.click("Remove login", "[role=dialog]");
  await app.see('"Main building" was removed.');
  await app.see("No Krossbooking login yet");
  // Suite Uno Bis has a job tomorrow, so it is only flagged.
  await app.see("No longer in Krossbooking, but still in the schedule");
  await app.waitFor("the change in the cloud", async () =>
    places().every((p) => p.external_removed),
  );
  const archived = places().map((p) => [p.name, p.archived]);
  assert.deepEqual(archived.sort(), [
    ["Suite Due", true],
    ["Suite Tre", true],
    ["Suite Uno Bis", false],
  ]);
  await shot("8-removed");
});

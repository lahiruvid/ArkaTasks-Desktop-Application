// The real app against fake servers: sign-in, the Krossbooking window, sync, errors, restart.
// See ../README.md for how to run it.
import assert from "node:assert/strict";
import {
  mkdirSync,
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

/** Today plus `days`, as the app and as Krossbooking write it. */
function day(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const [d, m, y] = [
    date.getDate(),
    date.getMonth() + 1,
    date.getFullYear(),
  ].map((n) => String(n).padStart(2, "0"));
  return { iso: `${y}-${m}-${d}`, kb: `${d}/${m}/${y}` };
}
const today = day(0);
const tomorrow = day(1);
const places = () =>
  JSON.parse(
    database.sql(
      "SELECT payload->'properties' FROM public.app_state WHERE id = 'main'",
    ),
  );
const jobs = () =>
  JSON.parse(
    database.sql(
      "SELECT payload->'jobs' FROM public.app_state WHERE id = 'main'",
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
  krossbooking = new FakeKrossbooking(PASSWORD);
  await Promise.all([supabase.start(), krossbooking.start()]);
  krossbooking.rows.set(today.kb, [
    `101;;Suite Uno;Via Esempio 1;${today.iso} 17:00;5;;; Anna`,
    `102;;Suite Due;via esempio 23;${tomorrow.iso};4;;; Anna`,
  ]);
  krossbooking.rows.set(tomorrow.kb, [
    `102;;Suite Due;via esempio 23;${tomorrow.iso};4;;; Anna`,
  ]);
  // The update check goes to the fake server too, never to the real address.
  const data = join(home, "share", "com.arkatasks.desktop");
  mkdirSync(data, { recursive: true });
  writeFileSync(
    join(data, "connection.json"),
    JSON.stringify({ update_url: `${supabase.url}/latest.json` }),
  );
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

test("the owner logs in on Krossbooking's page, then places and jobs arrive", async () => {
  await app.click("Settings");
  await app.see("Not connected yet");
  await app.type("Krossbooking address", "https://demo-hotel.krossbooking.com");
  await app.click("Save Krossbooking settings");
  await app.see("Saved.");
  await app.click("Connect Krossbooking");
  await app.see("Log in in the Krossbooking window.");
  await app.waitFor(
    "the first try",
    async () => krossbooking.requests.length > 0,
  );
  await shot("4-waiting-for-login");
  assert.equal(
    count("public.app_state WHERE payload->'properties' @> '[{}]'"),
    0,
  );

  krossbooking.ownerIsTyping = true;
  await app.see("2 places read, 2 new. 2 new jobs, 0 changed.");
  krossbooking.ownerIsTyping = false;
  await shot("5-connected");
  assert.equal(
    krossbooking.requests[0],
    `?data=${encodeURIComponent(today.kb)}&cod_user=&arr=1&id_rooms=&dep=0&per=0&emp=0`,
  );

  await app.waitFor("places in the cloud", async () => places().length === 2);
  assert.deepEqual(
    places()
      .map((p) => [p.name, p.address, p.external_key])
      .sort(),
    [
      ["Suite Due", "via esempio 23", "kb:demo-hotel:102"],
      ["Suite Uno", "Via Esempio 1", "kb:demo-hotel:101"],
    ],
  );
  assert.deepEqual(
    jobs()
      .map((j) => [
        j.place_name,
        j.date,
        j.krossbooking.check_in_time,
        j.krossbooking.guests,
        j.status,
        j.job_assignments.length,
      ])
      .sort(),
    [
      ["Suite Due", tomorrow.iso, null, 4, "pending", 0],
      ["Suite Uno", today.iso, "17:00", 5, "pending", 0],
    ],
  );
  const employees = `jsonb_array_length(payload->'employees') = 1`;
  assert.equal(count(`public.app_state WHERE ${employees}`), 1);
});

test("Krossbooking's page can use no other command of the app", async () => {
  await app.waitFor(
    "the page's report",
    async () => krossbooking.allowed.length > 0,
  );
  assert.deepEqual(krossbooking.allowed.flat(), []);
});

test("the pages open by their own address and show the places", async () => {
  await app.go("/properties/");
  await app.see("Suite Due");
  await shot("5-properties");
  await app.go("/calendar/");
  await app.see("From Krossbooking (2)");
  await app.see("Check-in, no time · 4 guests");
  await app.click("Assign Anna Example to Suite Due");
  await app.see("1 of 2 places have cleaners");
  await app.waitFor("the tick in the cloud", async () =>
    jobs().some(
      (j) => j.place_name === "Suite Due" && j.job_assignments.length === 1,
    ),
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
  assert.match(opened, /Suite(%20|\+)Due/);
  await app.see("Dashboard");
});

test("when Krossbooking is down, nothing changes and the owner sees why", async () => {
  krossbooking.down = true;
  const before = JSON.stringify(places());
  await app.go("/settings/");
  await app.click("Sync now", "#krossbooking");
  await app.see("Krossbooking has a problem right now (HTTP 503)");
  assert.equal(JSON.stringify(places()), before);
  await shot("8-down");
  krossbooking.down = false;
});

test("the next sync renames, keeps missing places and the cleaner, and makes no doubles", async () => {
  krossbooking.rows.set(today.kb, []);
  krossbooking.rows.set(tomorrow.kb, [
    `102;10:00;Suite Due Bis;via esempio 23;${tomorrow.iso} 15:30;2;1 double;;`,
  ]);
  await app.click("Sync now", "#krossbooking");
  await app.see("1 place read, 0 new. 0 new jobs, 1 changed.");
  await app.waitFor("the change in the cloud", async () =>
    places().some((p) => p.name === "Suite Due Bis"),
  );
  assert.equal(jobs().length, 2);
  const job = jobs().find((j) => j.date === tomorrow.iso);
  assert.equal(job.job_assignments.length, 1, "Anna is still assigned");
  assert.equal(job.krossbooking.check_in_time, "15:30");
  assert.equal(places().find((p) => p.name === "Suite Uno").archived, false);
});

/** As if the last good sync was yesterday. */
const newDay = () =>
  app.run(
    `const key = "arkatasks_krossbooking_sync";
     const goodAt = new Date(Date.now() - 86400000).toISOString();
     localStorage.setItem(key, JSON.stringify({ goodAt, triedOn: null, error: null }));`,
  );

test("after a restart the owner is still signed in, and the app syncs by itself", async () => {
  await newDay();
  await app.close();
  krossbooking.rows.get(today.kb).push(`103;;Suite Tre;;${today.iso};3;;;`);
  const before = krossbooking.requests.length;
  await app.open();
  await app.see("Dashboard");
  await app.waitFor("the new place in the cloud", async () =>
    places().some((p) => p.name === "Suite Tre"),
  );
  assert.equal(krossbooking.requests.length, before + 2, "two days, once each");
  assert.equal(count("public.app_heartbeat"), 1);
});

test("an expired login changes nothing and asks to connect again", async () => {
  krossbooking.sessions.clear();
  await newDay();
  await app.go("/");
  await app.see("Krossbooking login expired, connect again.");
  assert.equal(places().length, 3);
  await shot("9-expired");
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
    if (/\.log|\.json$/.test(file))
      assert.ok(!content.includes("session="), `cookie found in ${file}`);
  }
  assert.ok(read > 5, `only ${read} files could be read`);
});

// The real app against fake servers: sign-in, the Krossbooking window, sync, errors, restart.
// See ../README.md for how to run it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
import { FakeSentry } from "./support/fake-sentry.mjs";
import { FakeSupabase, PUBLISHABLE_KEY } from "./support/fake-supabase.mjs";

const PASSWORD = "e2e-Secret-Pass-1";
const binary =
  process.env.ARKATASKS_BINARY ??
  fileURLToPath(
    new URL("../src-tauri/target/debug/arkatasks-desktop", import.meta.url),
  );
const home = mkdtempSync(join(tmpdir(), "arkatasks-e2e-"));

let database, supabase, krossbooking, sentry, app;

/** Today in Italy plus `days`, as the app and as Krossbooking write it. */
function day(days) {
  const iso = new Date(Date.now() + days * 86_400_000).toLocaleDateString(
    "en-CA",
    { timeZone: "Europe/Rome" },
  );
  const [y, m, d] = iso.split("-");
  return { iso, kb: `${d}/${m}/${y}` };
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
    `UPDATE public.app_state SET payload = payload || '{"employees": [{"id": "e_anna", "name": "Anna Example", "phone": "390000000001", "color_code": "#0d9488", "archived": false}], "owners": [{"id": "o_1", "name": "Owner One", "whatsapp": null, "archived": false}]}'`,
  );
  supabase = new FakeSupabase(database);
  krossbooking = new FakeKrossbooking(PASSWORD);
  sentry = new FakeSentry();
  await Promise.all([supabase.start(), krossbooking.start(), sentry.start()]);
  krossbooking.rows.set(today.kb, [
    `101;;Suite Uno;Via Esempio 1;${today.iso} 17:00;5;;; Operator One`,
    `102;;Suite Due;via esempio 23;${tomorrow.iso};4;;;`,
  ]);
  // Guests arrive in Suite Due today and leave it tomorrow.
  krossbooking.arrivalsOnly.set(today.kb, ["Suite Due"]);
  krossbooking.rows.set(tomorrow.kb, [
    // Nobody is chosen for it in Krossbooking. It is a job all the same.
    `102;;Suite Due;via esempio 23;${tomorrow.iso};4;;;`,
  ]);
  // The update check goes to the fake server too, never to the real address.
  app = new DesktopApp({ binary, home, krossbooking: krossbooking.url });
  mkdirSync(app.data, { recursive: true });
  writeFileSync(
    join(app.data, "connection.json"),
    JSON.stringify({
      update_url: `${supabase.url}/latest.json`,
      sentry_dsn: sentry.dsn,
    }),
  );
  await app.open();
});

after(async () => {
  await app?.close().catch(() => undefined);
  app?.stop();
  supabase?.stop();
  krossbooking?.stop();
  sentry?.stop();
  database?.drop();
});

/** The page that the browser tab shows at the end of a sign-in. */
const tabSays = (text) =>
  app.waitFor(`the browser tab: ${text}`, async () =>
    readFileSync(join(app.data, "sign-in-tab.html"), "utf8").includes(text),
  );

test("first start: connect to Supabase, then sign in with Google", async () => {
  await app.see("Supabase project URL");
  await app.type("Supabase project URL", supabase.url);
  await app.type("Publishable (anon) key", PUBLISHABLE_KEY);
  await app.click("Connect");
  await app.see("Owner sign-in with Google");
  await shot("1-sign-in");

  supabase.email = null;
  await app.click("Owner sign-in with Google");
  await app.see("Sign-in didn't finish.");
  await tabSays("Sign-in didn’t finish.");
  await shot("2-try-again");

  supabase.email = "stranger@example.com";
  await app.click("Try again");
  await app.see("stranger@example.com is not on the ArkaTasks access list");
  await tabSays("Sign-in didn’t finish.");
  await shot("2-refused");
});

test("the owner gets in", async () => {
  supabase.email = "owner@example.com";
  await app.click("Owner sign-in with Google");
  await app.see("Dashboard");
  await app.see("Schedule");
  await tabSays("You’re signed in to ArkaTasks.");
  await shot("3-dashboard");
  const back = supabase.redirects.map((address) => new URL(address));
  assert.equal(new Set(back.map((address) => address.pathname)).size, 3);
  for (const { origin, pathname } of back) {
    assert.match(origin, /^http:\/\/127\.0\.0\.1:471[0-4]$/);
    assert.match(pathname, /^\/auth-callback\/[0-9a-f]{32}$/);
  }
  // Nobody listens there any more.
  await assert.rejects(fetch(back[2]));
});

const section = "#krossbooking";
const card = (name) => `li[aria-label="${name}"]`;

test("the owner adds an account and logs in on Krossbooking's page, then places and jobs arrive", async () => {
  await app.click("Settings");
  await app.click("Krossbooking", 'nav[aria-label="Settings sections"]');
  await app.see("No account yet.");
  await app.click("Add account", section);
  await app.type("Krossbooking address", "https://demo-hotel.krossbooking.com");
  await app.click("Save and log in", section);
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
  await app.see("Account 1: Today: 1 job. Tomorrow: 1 job. 2 new places.");
  krossbooking.ownerIsTyping = false;
  await shot("5-connected");
  assert.equal(
    krossbooking.requests[0],
    `?data=${encodeURIComponent(today.kb)}&cod_user=&arr=0&id_rooms=&dep=1&per=0&emp=0`,
  );
  assert.match(krossbooking.pageRequests[0], /&dep=1&per=0&emp=0&time=\d{13}$/);
  assert.deepEqual([...krossbooking.askedLanguages], ["en-GB,en;q=0.9"]);

  await app.waitFor("places in the cloud", async () => places().length === 2);
  assert.deepEqual(
    places()
      .map((p) => [p.name, p.address, p.external_key])
      .sort(),
    [
      ["Suite Due", "via esempio 23", "kb:suite due|via esempio 23"],
      ["Suite Uno", "Via Esempio 1", "kb:suite uno|via esempio 1"],
    ],
  );
  assert.deepEqual(
    jobs()
      .map((j) => [
        j.place_name,
        j.date,
        j.krossbooking.listed_on.join(),
        j.krossbooking.check_in_date,
        j.krossbooking.check_in_time,
        j.krossbooking.guests,
        j.status,
        j.job_assignments.length,
      ])
      .sort(),
    [
      // Only on the day the guests leave.
      [
        "Suite Due",
        tomorrow.iso,
        tomorrow.iso,
        tomorrow.iso,
        null,
        4,
        "pending",
        0,
      ],
      ["Suite Uno", today.iso, today.iso, today.iso, "17:00", 5, "pending", 0],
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
  // The Schedule opens on tomorrow, whose list has only one of the two.
  await app.see("From Krossbooking (1)");
  await app.see("4 guests: set beds");
  await app.click("Assign Anna Example to Suite Due");
  await app.see("1 of 1 places have cleaners");
  await app.waitFor("the tick in the cloud", async () =>
    jobs().some(
      (j) => j.place_name === "Suite Due" && j.job_assignments.length === 1,
    ),
  );
  await shot("6-schedule");
});

test("WhatsApp messages open in the normal browser, not in the app window", async () => {
  await app.go("/");
  // The dashboard opens on tomorrow, the day with Anna's job.
  await app.see("You earn tomorrow");
  await app.see("Suite Due");
  await app.click("WhatsApp cleaners");
  await app.click("Send");
  const links = join(app.data, "opened-links.txt");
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
  // The app syncs each time it opens.
  await app.go("/settings/");
  await app.see("Krossbooking sync failed");
  await app.see("Krossbooking has a problem right now (HTTP 503)");
  assert.equal(JSON.stringify(places()), before);
  await shot("8-down");
  await app.click("Later", "[role=dialog]");
  await app.go("/calendar/");
  await app.see("Account 1: sync failed.");
  await app.click("Later", "[role=dialog]");
  krossbooking.down = false;
  await app.go("/settings/");
  await app.see("Connected");
});

test("Sentry has one issue for each failed day, the logs of every sync, and a masked recording", async () => {
  const title = "Krossbooking: server error";
  const ended = () => sentry.logged("sync ended");
  // Logs leave the computer in batches, issues at once.
  const tags = await app.waitFor("an issue for each failed day", async () => {
    const failed = ended().filter((log) => log.result === "failed").length;
    // A page that opens during a sync cannot start another one. That is one issue.
    const busy = sentry.tagsOf("Krossbooking: a sync is already running");
    const found = sentry.tagsOf(title);
    const syncs = failed - busy.length;
    return syncs >= 2 && found.length === 2 * syncs && found;
  });
  for (const { step, account, app_version, replayId } of tags) {
    assert.deepEqual([step, account], ["page-download", "Account 1"]);
    assert.match(app_version, /^\d+\.\d+\.\d+$/);
    assert.match(replayId, /^[0-9a-f]{32}$/);
  }
  const daysOf = (iso) => tags.filter(({ day }) => day === iso).length;
  assert.equal(daysOf(today.iso), tags.length / 2);
  assert.equal(daysOf(tomorrow.iso), tags.length / 2);
  const { contexts } = sentry.issues.find((i) => i.message === title);
  assert.equal(contexts["Rust Tracing Fields"].page_status, 503);

  const [first] = ended();
  assert.deepEqual(
    [first.account, first.result, first.days, first.cleanings],
    ["Account 1", "ok", 2, 2],
  );
  assert.ok(first.took_ms > 0);
  assert.ok(sentry.logged("sync started").length >= ended().length);
  assert.deepEqual(
    sentry
      .logged("cleanings read")
      .slice(0, 2)
      .map((log) => [log.day, log.cleanings, log.csv_rows, log.csv_skipped]),
    [
      [today.iso, 1, 2, 0],
      [tomorrow.iso, 1, 1, 0],
    ],
  );
  const [saved] = sentry.logged("jobs saved");
  assert.deepEqual([saved.new_places, saved.added], [2, 2]);

  const recordings = await app.waitFor("a recording", async () => {
    const ids = tags.map((t) => t.replayId);
    const found = sentry.recordings.filter((r) => ids.includes(r.replay_id));
    return found.length > 0 && found;
  });
  const shown = recordings.map((r) => r.content).join();
  assert.ok(shown.includes("****"));
  for (const secret of ["Suite Due", "Anna", "Account 1", "example.com"])
    assert.ok(!shown.includes(secret), `${secret} is in a recording`);
});

test("a cleaning page that does not add up changes no job", async () => {
  const before = JSON.stringify([places(), jobs()]);
  const rows = krossbooking.rows.get(tomorrow.kb);
  krossbooking.rows.set(tomorrow.kb, []);
  krossbooking.wrongBy.departures = 1;
  await app.click("Sync now", card("Account 1"));
  await app.see("Krossbooking sync failed");
  await app.see(
    "page says 2 departures and 2 guests, but ArkaTasks read 1 and 2.",
  );
  assert.equal(JSON.stringify([places(), jobs()]), before);
  await app.click("Later", "[role=dialog]");
  krossbooking.wrongBy.departures = 0;
  krossbooking.rows.set(tomorrow.kb, rows);
  await app.click("Sync now", card("Account 1"));
  await app.see("Connected");
});

test("when only the CSV fails, every cleaning still comes in from the page", async () => {
  const cleanings = () =>
    JSON.stringify(
      jobs()
        .map(({ place_name, date, status, krossbooking: k }) => [
          ...[place_name, date, status, k.listed_on.join()],
          ...[k.check_in_date, k.check_in_time, k.guests],
        ])
        .sort(),
    );
  const before = cleanings();
  const folder = join(app.data, "logs", "failed-pages");
  const pages = () =>
    readdirSync(folder).filter((file) => file.endsWith("_page.html"));
  const kept = pages().length;
  krossbooking.listIsDown = true;
  krossbooking.wrongBy.arrivals = 1;
  await app.click("Sync now", card("Account 1"));
  await app.see("Account 1: the CSV failed");
  await app.see("Account 1: same-day marks can be missing");
  await app.see("Connected");
  await shot("8-csv-failed");
  assert.equal(cleanings(), before, "what was known stays");
  // Only on this computer, to compare them with an older page.
  assert.equal(pages().length, kept + 2, "both days");
  assert.match(readFileSync(join(folder, pages().at(-1)), "utf8"), /roomrow/);
  const steps = (title) => sentry.tagsOf(title).map(({ step }) => step);
  await app.waitFor("both problems in Sentry", async () => {
    const differ = "Krossbooking: arrivals of the cleaning page differ";
    return (
      steps(differ).includes("arrivals-check") &&
      steps("Krossbooking: server error").includes("csv-download")
    );
  });

  krossbooking.listIsDown = false;
  krossbooking.wrongBy.arrivals = 0;
  await app.click("Sync now", card("Account 1"));
  await app.waitFor(
    "the end of the alerts",
    async () => !/the CSV failed|same-day marks/.test(await app.text()),
  );
});

test("the next sync has other IDs, keeps missing places and the cleaner, and makes no doubles", async () => {
  krossbooking.rows.set(today.kb, []);
  krossbooking.rows.set(tomorrow.kb, [
    `977;10:00;SUITE DUE ;Via Esempio 23;${tomorrow.iso} 15:30;2;1 double;;`,
  ]);
  await app.click("Sync now", card("Account 1"));
  await app.see("Account 1: Today: 0 jobs. Tomorrow: 1 job.");
  await app.waitFor("the change in the cloud", async () =>
    jobs().some((j) => j.krossbooking.check_in_time === "15:30"),
  );
  assert.deepEqual([places().length, jobs().length], [2, 2]);
  const job = jobs().find((j) => j.place_name === "Suite Due");
  assert.equal(job.job_assignments.length, 1, "Anna is still assigned");
  assert.equal(job.double_beds, 1, "the clear beds text is used");
  assert.equal(places().find((p) => p.name === "Suite Uno").archived, false);
});

test("Krossbooking in Italian, and a room that only its page has", async () => {
  krossbooking.language = "it";
  krossbooking.onPageOnly.set(today.kb, ["Suite Nuova"]);
  krossbooking.leavingAt.set("Suite Nuova", "10:30");
  await app.click("Sync now", card("Account 1"));
  await app.see("Account 1: Today: 1 job. Tomorrow: 1 job. 1 new place.");
  await app.waitFor("the new job in the cloud", async () =>
    jobs().some((j) => j.place_name === "Suite Nuova"),
  );
  const { krossbooking: details, date } = jobs().find(
    (j) => j.place_name === "Suite Nuova",
  );
  assert.deepEqual(
    [date, details.guests_leaving, details.check_in_date, details.next_unknown],
    [today.iso, 2, null, true],
  );
  assert.equal(details.check_out, "10:30", "the page knows when they leave");
  const due = jobs().find((j) => j.place_name === "Suite Due").krossbooking;
  assert.deepEqual(
    [due.check_in_time, due.guests, due.check_out],
    ["15:30", 2, "10:00"],
  );
  await app.go(`/calendar/?date=${today.iso}`);
  await app.see("Next guests not known yet");
  await shot("7-only-on-the-page");
  await app.go("/settings/");
  await app.see("Connected");
  // The list has it now, with its address.
  krossbooking.onPageOnly.clear();
  krossbooking.rows.set(today.kb, [
    `978;;Suite Nuova;Via Esempio 40;${tomorrow.iso};3;;;`,
  ]);
  await app.click("Sync now", card("Account 1"));
  await app.see("Account 1: Today: 1 job. Tomorrow: 1 job.");
  await app.waitFor("its address in the cloud", async () =>
    places().some(
      (p) => p.name === "Suite Nuova" && p.address === "Via Esempio 40",
    ),
  );
  krossbooking.rows.set(today.kb, []);
  krossbooking.language = "en";
});

test("a second account has its own login and brings no doubles", async () => {
  assert.equal(krossbooking.sessions.size, 1);
  await app.click("Add account", section);
  await app.type("Name", "City centre");
  await app.type(
    "Krossbooking address",
    "https://demo-centre.krossbooking.com",
  );
  const before = krossbooking.requests.length;
  await app.click("Save and log in", section);
  await app.waitFor(
    "the first try",
    async () => krossbooking.requests.length > before,
  );
  await sleep(1000);
  assert.equal(krossbooking.sessions.size, 1, "the first login does not count");
  krossbooking.ownerIsTyping = true;
  await app.see("City centre: Today: 0 jobs. Tomorrow: 1 job.");
  krossbooking.ownerIsTyping = false;
  await shot("8-two-accounts");
  assert.equal(krossbooking.sessions.size, 2);
  assert.equal(places().length, 3);

  // The first account is still logged in.
  await app.click("Sync now", card("Account 1"));
  await app.see("Account 1: Today: 0 jobs. Tomorrow: 1 job.");
});

test("after a restart the owner is still signed in, and the app syncs by itself", async () => {
  await app.close();
  krossbooking.rows
    .get(today.kb)
    .push(`103;;Suite Tre;Via Esempio 3;${today.iso};3;;;`);
  const before = krossbooking.requests.length;
  await app.open();
  await app.see("Dashboard");
  await app.waitFor("the new place in the cloud", async () =>
    places().some((p) => p.name === "Suite Tre"),
  );
  await app.waitFor(
    "both accounts",
    async () => krossbooking.requests.length >= before + 4,
  );
  assert.equal(krossbooking.requests.length, before + 4, "two days each");
  assert.equal(count("public.app_heartbeat"), 1);
});

test("one expired login: the pop-up, the menu, and the other account goes on", async () => {
  // The sessions are in the order of the logins.
  krossbooking.sessions.delete([...krossbooking.sessions][1]);
  krossbooking.rows
    .get(today.kb)
    .push(`104;;Suite Sei;Via Esempio 6;${today.iso};2;;;`);
  await app.go("/");
  await app.see("Krossbooking login failed");
  await app.see("Your other accounts work.");
  await shot("9-expired");
  await app.click("Later", "[role=dialog]");
  await app.see("City centre: login failed");
  await app.waitFor("the other account's place", async () =>
    places().some((p) => p.name === "Suite Sei"),
  );
  assert.equal(places().length, 5);
});

test("a removed account loses its login and keeps its places", async () => {
  await app.go("/settings/");
  // The sync of the new start has ended, and its window is closed.
  await app.see("Krossbooking login failed");
  await app.click("Later", "[role=dialog]");
  await sleep(1000);
  const sessions = join(app.data, "krossbooking");
  assert.equal(readdirSync(sessions).length, 2);
  await app.click("Remove", card("City centre"));
  await app.click("Remove account", "[role=dialog]");
  await app.see("City centre is removed.");
  assert.equal(readdirSync(sessions).length, 1);
  assert.equal(places().length, 5);
});

test("a cleaning that Krossbooking removes leaves the plan, and the owner sees who was planned", async () => {
  // Two of the tests before have taken a room off today's list.
  await app.see("Krossbooking removed 2 cleanings");
  await app.see("No cleaner was planned");
  await app.click("OK, I know");

  const list = krossbooking.rows.get(tomorrow.kb);
  krossbooking.rows.set(tomorrow.kb, [
    ...list,
    `106;;Suite Sette;Via Esempio 7;${tomorrow.iso};2;;;`,
  ]);
  await app.click("Sync now", card("Account 1"));
  await app.see("Tomorrow: 2 jobs.");
  await app.go("/calendar/");
  await app.click("Assign Anna Example to Suite Sette");
  const cleaning = () => jobs().find((j) => j.place_name === "Suite Sette");
  await app.waitFor(
    "the tick in the cloud",
    async () => cleaning().job_assignments.length === 1,
  );

  // The guests stay longer.
  krossbooking.rows.set(tomorrow.kb, list);
  await app.go("/settings/");
  await app.see("Krossbooking removed 1 cleaning");
  await app.see("Suite Sette · Tomorrow");
  await app.see("Anna was planned here. Tell them.");
  await shot("10-removed");
  await app.waitFor(
    "the change in the cloud",
    async () => cleaning().status === "cancelled",
  );
  await app.click("OK, I know");
  await app.waitFor(
    "the answer of the owner in the cloud",
    async () => cleaning().krossbooking.removal.is_seen,
  );
  assert.ok(!(await app.text()).includes("Krossbooking removed"));
});

test("a place without jobs is deleted for good, and comes back only with a later list", async () => {
  const list = krossbooking.rows.get(tomorrow.kb);
  const mistake = `105;;Suite Errore;Via Esempio 9;${tomorrow.iso};3;;;`;
  const sync = async (expected) => {
    await app.go("/settings/");
    await app.see("Connected");
    await app.click("Sync now", card("Account 1"));
    await app.see(expected);
  };
  const found = () => places().find((p) => p.name === "Suite Errore");
  krossbooking.rows.set(tomorrow.kb, [...list, mistake]);
  await sync("Tomorrow: 2 jobs.");
  await app.waitFor("the new place", async () => found());
  const firstId = found().id;
  // Nobody was assigned, so the job leaves tomorrow with the next list.
  krossbooking.rows.set(tomorrow.kb, list);
  await sync("Tomorrow: 1 job.");

  await app.go("/properties/");
  for (const name of ["Suite Errore", "Suite Sei"]) {
    await app.click("Archive place");
    await app.click("Place to archive", "[role=dialog]");
    await app.click(name, "[role=listbox]");
    await app.click("Archive", "[role=dialog]");
    await app.waitFor(`${name} archived`, async () =>
      places().some((p) => p.name === name && p.archived),
    );
  }
  const before = JSON.stringify(jobs());
  await app.click("Delete Suite Sei permanently");
  await app.click("Delete permanently", "[role=dialog]");
  await app.see("This place has 1 planned job, so it can't be deleted.");
  await shot("10-delete-blocked");
  await app.click("OK", "[role=dialog]");
  await app.click("Delete Suite Errore permanently");
  await app.click("Delete permanently", "[role=dialog]");
  await app.see("Suite Errore was deleted.");
  assert.equal(found(), undefined);
  assert.ok(places().some((p) => p.name === "Suite Sei"));
  assert.equal(JSON.stringify(jobs()), before, "no job changed");

  await sync("Tomorrow: 1 job.");
  assert.equal(found(), undefined);
  krossbooking.rows.set(tomorrow.kb, [...list, mistake]);
  await sync("Tomorrow: 2 jobs.");
  await app.waitFor("the place again", async () => found());
  assert.notEqual(found().id, firstId);
  assert.equal(found().single_beds + found().double_beds, 0);
});

test("Download PDF saves a file with the data of the report", async () => {
  const folder = join(app.data, "saved");
  await app.go("/reports/");
  await app.click("Monthly");
  // No folder yet: as if the owner had closed the question of Windows.
  await app.click("Download PDF");
  await sleep(1500);
  assert.ok(!(await app.text()).includes("PDF saved"));
  mkdirSync(folder);
  await app.click("Download PDF");
  await app.see("PDF saved:");
  await shot("11-pdf-saved");
  const [name, ...others] = readdirSync(folder);
  assert.deepEqual(others, []);
  assert.match(name, /_detail_.*\.pdf$/);
  const text = execFileSync("pdftotext", ["-layout", join(folder, name), "-"], {
    encoding: "utf8",
  });
  assert.match(text, /Suite Due/);
  await app.click("Open PDF");
  await sleep(500);
  assert.ok(!(await app.text()).includes("did not open"));

  // The backup goes the same way.
  await app.go("/settings/#backups");
  await app.click("Download JSON");
  const backup = await app.waitFor("the backup", async () =>
    readdirSync(folder).find((file) => file.endsWith(".json")),
  );
  const saved = JSON.parse(readFileSync(join(folder, backup), "utf8"));
  assert.equal(saved.properties.length, places().length);
});

test("the owner adds a place, and types its prices with a comma", async () => {
  await app.go("/properties/");
  await app.click("Add property");
  await app.click("Owner", "[role=dialog]");
  await app.click("Owner One", "[role=listbox]");
  await app.click("Select size", "[role=dialog]");
  await app.click("Camera", "[role=listbox]");
  for (const [label, value] of [
    ["Place name", "Casa Olivo"],
    ["Single beds", "1"],
    ["Price per single bed", "5"],
    ["Double beds", "2"],
    ["Price per double bed", "8,50"],
    ["Owner pay", "60"],
    ["Employee pay", "35.5"],
    ["Extra cost", "3,25"],
  ])
    await app.type(label, value);
  // 5 + 2 × 8.50 + 3.25
  await app.see("25,25");
  await shot("12-add-property");
  await app.click("Add property", "[role=dialog]");
  const place = await app.waitFor("the place in the cloud", async () =>
    places().find((p) => p.name === "Casa Olivo"),
  );
  assert.deepEqual(
    [place.double_sheet_cost, place.employee_pay_amount, place.product_cost],
    [8.5, 35.5, 3.25],
  );
  await app.see("Added by you (1)");
  await shot("13-properties");
});

test("without the internet the owner sees the saved plan, and can change it when it is back", async () => {
  const isGrey = (label) =>
    app.run(
      `return [...document.querySelectorAll("button")].find((e) =>
         (e.getAttribute("aria-label") ?? e.textContent).trim() === arguments[0]).disabled`,
      label,
    );
  supabase.isGone = true;
  await app.go("/calendar/");
  await app.see("No internet. You see the saved plan.");
  await sleep(2000); // the sync of the page before
  const syncs = krossbooking.requests.length;
  await app.see("Suite Due");
  for (const label of ["Save as default", "Sync now"])
    assert.equal(await isGrey(label), true, label);
  await shot("14-no-internet");
  await sleep(1000);
  assert.equal(krossbooking.requests.length, syncs, "no sync now");

  // It asks every ten seconds.
  supabase.isGone = false;
  await app.see("Online again.", 30);
  assert.equal(await isGrey("Save as default"), false);
  await app.waitFor(
    "the sync of the start",
    async () => krossbooking.requests.length > syncs,
  );
});

test("the password is in no file, no web storage, and no request to Supabase or Sentry", async () => {
  const stored = await app.run(
    "return JSON.stringify([{ ...localStorage }, { ...sessionStorage }])",
  );
  assert.ok(!stored.includes(PASSWORD));
  assert.ok(!supabase.bodies.some((b) => b.includes(PASSWORD)));
  const token = JSON.parse(
    await app.run("return localStorage['arkatasks-auth']"),
  );
  assert.ok(sentry.bodies.length > 10);
  for (const secret of [
    ...[PASSWORD, "session=", token.access_token, token.refresh_token],
    ...[PUBLISHABLE_KEY, "owner@example.com", "stranger@example.com"],
    ...["390000000001", "/auth-callback/"],
  ])
    assert.ok(
      !sentry.bodies.some((body) => body.includes(secret)),
      `${secret} went to Sentry`,
    );
  const files = [home, app.data]
    .flatMap((folder) =>
      readdirSync(folder, { recursive: true }).map((f) => join(folder, f)),
    )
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
      // A file that the web view has just deleted, or that it has open on Windows.
      if (["ENOENT", "EBUSY", "EPERM"].includes(error.code)) continue;
      throw error;
    }
    read += 1;
    assert.ok(!content.includes(PASSWORD), `password found in ${file}`);
    if (/\.log|\.json$/.test(file))
      assert.ok(!content.includes("session="), `cookie found in ${file}`);
  }
  assert.ok(read > 5, `only ${read} files could be read`);
});

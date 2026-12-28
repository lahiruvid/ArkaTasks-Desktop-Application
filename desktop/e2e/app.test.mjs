// The real app against fake servers: sign-in, the Krossbooking window, sync, errors, restart.
// See ../README.md for how to run it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { PUBLISHABLE_KEY } from "./support/fake-supabase.mjs";
import { accountCard as card, day, PASSWORD, Stage } from "./support/stage.mjs";

const today = day(0);
const tomorrow = day(1);
const stage = new Stage();
const { database, supabase, krossbooking, sentry, places, jobs, count } = stage;
const { hotel } = krossbooking;
const shot = (name) => stage.shot(name);
let app;

before(async () => {
  database.sql(
    `UPDATE public.app_state SET payload = payload || '{"employees": [{"id": "e_anna", "name": "Anna Example", "phone": "390000000001", "color_code": "#0d9488", "archived": false}]}'`,
  );
  hotel.rows.set(today.kb, [
    `101;;Suite Uno;Via Esempio 1;${today.iso} 17:00;5;;; Operator One`,
    `102;;Suite Due;via esempio 23;${tomorrow.iso};4;;;`,
  ]);
  // Guests arrive in Suite Due today and leave it tomorrow.
  hotel.arrivalsOnly.set(today.kb, ["Suite Due"]);
  hotel.rows.set(tomorrow.kb, [
    // Nobody is chosen for it in Krossbooking. It is a job all the same.
    `102;;Suite Due;via esempio 23;${tomorrow.iso};4;;;`,
  ]);
  await stage.open();
  ({ app } = stage);
});

after(() => stage.close());

test("first start: connect to Supabase, then sign in with Google", async () => {
  await stage.connectToSupabase();
  await shot("1-sign-in");

  supabase.email = null;
  await app.click("Owner sign-in with Google");
  await app.see("Sign-in didn't finish.");
  await stage.tabSays("Sign-in didn’t finish.");
  await shot("2-try-again");

  supabase.email = "stranger@example.com";
  await app.click("Try again");
  await app.see("stranger@example.com is not on the ArkaTasks access list");
  await stage.tabSays("Sign-in didn’t finish.");
  await shot("2-refused");
});

test("the owner gets in", async () => {
  await stage.signIn();
  await stage.tabSays("You’re signed in to ArkaTasks.");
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

test("the owner adds an account and logs in on Krossbooking's page, then places and jobs arrive", async () => {
  await stage.openKrossbookingSettings();
  await app.see("No account yet.");
  await stage.addAccount(null, "https://demo-hotel.krossbooking.com");
  await app.waitFor(
    "the first try",
    async () => krossbooking.requests.length > 0,
  );
  await shot("4-waiting-for-login");
  assert.equal(
    count("public.app_state WHERE payload->'properties' @> '[{}]'"),
    0,
  );

  await krossbooking.whileOwnerLogsIn(() =>
    app.see("Account 1: Today: 1 job. Tomorrow: 1 job. 2 new places."),
  );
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
  assert.match(
    opened,
    /^https:\/\/api\.whatsapp\.com\/send\?phone=390000000001&text=/,
  );
  assert.match(opened, /Suite(%20|\+)Due/);
  // Its guests arrive tomorrow too, and Krossbooking does not give the times.
  assert.match(
    decodeURIComponent(opened),
    /Out time not given, same-day check-in time not given/,
  );
  await app.see("Dashboard");
});

test("Supabase keeps the newest 50 copies of the data, and the app goes on saving", async () => {
  // As before this limit: nothing ever took a copy away.
  database.sql(`
    ALTER TABLE public.app_state_history DISABLE TRIGGER USER;
    INSERT INTO public.app_state_history (payload, summary)
      SELECT payload, 'old' FROM public.app_state, generate_series(1, 120);
    ALTER TABLE public.app_state_history ENABLE TRIGGER USER;`);
  const newest = () =>
    Number(database.sql("SELECT max(id) FROM public.app_state_history"));
  const dailyBackups = count("public.app_full_backups");
  assert.ok(count("public.app_state_history") > 120);
  // A cleared day keeps who was there before.
  const isPlanned = () =>
    jobs().find((j) => j.place_name === "Suite Due").status === "pending";

  // The Schedule opens on tomorrow.
  await app.go("/calendar/");
  for (const [button, planned] of [
    ["Unassign Anna Example from Suite Due", false],
    ["Assign Anna Example to Suite Due", true],
  ]) {
    const before = newest();
    await app.click(button);
    await app.waitFor(
      "the change and its copy in the cloud",
      async () => isPlanned() === planned && newest() > before,
    );
    assert.equal(count("public.app_state_history"), 50);
  }
  // The copy of the last change can bring the plan back.
  const [copy] = JSON.parse(
    database.sql(
      "SELECT json_build_array(payload) FROM public.app_state_history ORDER BY id DESC LIMIT 1",
    ),
  );
  assert.deepEqual(copy.jobs, jobs());
  assert.equal(count("public.app_full_backups"), dailyBackups);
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
  const rows = hotel.rows.get(tomorrow.kb);
  hotel.rows.set(tomorrow.kb, []);
  hotel.wrongBy.departures = 1;
  await app.click("Sync now", card("Account 1"));
  await app.see("Krossbooking sync failed");
  await app.see("page says 2 check-outs, but ArkaTasks read 1.");
  assert.equal(JSON.stringify([places(), jobs()]), before);
  await app.click("Later", "[role=dialog]");
  hotel.wrongBy.departures = 0;
  hotel.rows.set(tomorrow.kb, rows);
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
  hotel.trouble.list = "down";
  hotel.wrongBy.arrivals = 1;
  await app.click("Sync now", card("Account 1"));
  await app.see("demo-hotel: the CSV failed");
  await app.see("The same-day check-ins are not Krossbooking's total.");
  await app.see("Connected");
  await shot("8-csv-failed");
  assert.equal(cleanings(), before, "what was known stays");
  const steps = (title) => sentry.tagsOf(title).map(({ step }) => step);
  await app.waitFor("both problems in Sentry", async () => {
    const differ = "Krossbooking: arrivals of the cleaning page differ";
    return (
      steps(differ).includes("arrivals-check") &&
      steps("Krossbooking: server error").includes("csv-download")
    );
  });

  hotel.trouble.list = null;
  hotel.wrongBy.arrivals = 0;
  await app.click("Sync now", card("Account 1"));
  await app.waitFor(
    "the end of the alerts",
    async () => !/the CSV failed|same-day check-ins/.test(await app.text()),
  );
});

test("the next sync has other IDs, keeps missing places and the cleaner, and makes no doubles", async () => {
  hotel.rows.set(today.kb, []);
  hotel.rows.set(tomorrow.kb, [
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
  hotel.language = "it";
  hotel.onPageOnly.set(today.kb, ["Suite Nuova"]);
  hotel.leavingAt.set("Suite Nuova", "10:30");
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
    [today.iso, 3, null, true],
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
  hotel.onPageOnly.clear();
  hotel.rows.set(today.kb, [
    `978;;Suite Nuova;Via Esempio 40;${tomorrow.iso};3;;;`,
  ]);
  await app.click("Sync now", card("Account 1"));
  await app.see("Account 1: Today: 1 job. Tomorrow: 1 job.");
  await app.waitFor("its address in the cloud", async () =>
    places().some(
      (p) => p.name === "Suite Nuova" && p.address === "Via Esempio 40",
    ),
  );
  hotel.rows.set(today.kb, []);
  hotel.language = "en";
});

test("a second account has its own login and brings no doubles", async () => {
  assert.equal(krossbooking.sessions.size, 1);
  const before = krossbooking.requests.length;
  await stage.addAccount("City centre", "https://demo-centre.krossbooking.com");
  await app.waitFor(
    "the first try",
    async () => krossbooking.requests.length > before,
  );
  await sleep(1000);
  assert.equal(krossbooking.sessions.size, 1, "the first login does not count");
  await krossbooking.whileOwnerLogsIn(() =>
    app.see("City centre: Today: 0 jobs. Tomorrow: 1 job."),
  );
  await shot("8-two-accounts");
  assert.equal(krossbooking.sessions.size, 2);
  assert.equal(places().length, 3);

  // The first account is still logged in.
  await app.click("Sync now", card("Account 1"));
  await app.see("Account 1: Today: 0 jobs. Tomorrow: 1 job.");
});

test("after a restart the owner is still signed in, and the app syncs by itself", async () => {
  await app.close();
  hotel.rows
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
  krossbooking.sessions.delete([...krossbooking.sessions.keys()][1]);
  hotel.rows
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

test("a place without jobs is deleted for good, and comes back only with a later list", async () => {
  const list = hotel.rows.get(tomorrow.kb);
  const mistake = `105;;Suite Errore;Via Esempio 9;${tomorrow.iso};3;;;`;
  const sync = async (expected) => {
    await app.go("/settings/");
    await app.see("Connected");
    await app.click("Sync now", card("Account 1"));
    await app.see(expected);
  };
  const found = () => places().find((p) => p.name === "Suite Errore");
  hotel.rows.set(tomorrow.kb, [...list, mistake]);
  await sync("Tomorrow: 2 jobs.");
  await app.waitFor("the new place", async () => found());
  const firstId = found().id;
  // Nobody was assigned, so the job leaves tomorrow with the next list.
  hotel.rows.set(tomorrow.kb, list);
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
  hotel.rows.set(tomorrow.kb, [...list, mistake]);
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
  const files = [stage.home, app.data]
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

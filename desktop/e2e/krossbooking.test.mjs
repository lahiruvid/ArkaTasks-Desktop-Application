// The way of a cleaning, from the address that the owner types to the row in the Schedule, the PDF
// and the WhatsApp message, with the saved pages of three real hotels. See ../README.md for how to
// run it.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { readPdf } from "../../frontend/e2e/support/read-pdf.mjs";
import { FakeHotel } from "./support/fake-hotel.mjs";
import {
  checkOutsOf,
  SavedHotel,
  savedPage,
  totalOf,
} from "./support/saved-hotel.mjs";
import { day, KROSSBOOKING_SECTION, Stage } from "./support/stage.mjs";

const today = day(0);
const tomorrow = day(1);
const stage = new Stage();
const { database, krossbooking, sentry, places, jobs } = stage;
let app;

/** `typed`: the address as the owner types or copies it. */
const HOTELS = [
  {
    name: "Account 1",
    id: "demo-one",
    typed: "https://demo-one.krossbooking.com/admin/pulizia?data=27/12/2026",
    pages: ["27", "28", "29", "30", "31"].map((d) =>
      savedPage(`2026-12-${d}`, ""),
    ),
  },
  {
    // It counts adults and children apart, with another icon.
    name: "Account 2",
    id: "demo-two",
    typed: "  Demo-Two  ",
    pages: ["27", "28", "29", "31"].map((d) =>
      savedPage(`2026-12-${d}`, "-adults"),
    ),
  },
  {
    name: "Account 3",
    id: "demo-three",
    typed: "demo-three.krossbooking.com",
    pages: ["27", "28", "29", "30", "31"].map((d) =>
      savedPage(`2026-12-${d}`, "-big"),
    ),
  },
].map((hotel) => ({ ...hotel, site: new SavedHotel() }));

/** What the app has saved about a day of a hotel, in the words of `checkOutsOf`. */
const savedCheckOuts = (hotelId, { iso }) => {
  const rooms = new Map(places().map((p) => [p.id, p.external_room_id]));
  return jobs()
    .filter(
      ({ krossbooking: k }) =>
        k?.hotel_id === hotelId && k.listed_on.includes(iso),
    )
    .map(({ property_id, place_name, krossbooking: k }) => ({
      id: rooms.get(property_id),
      name: place_name,
      leaving: { time: k.check_out || null, guests: k.guests_leaving },
      arriving: k.same_day ? { time: k.check_in_time, guests: k.guests } : null,
    }));
};

const byRoom = (checkOuts) =>
  [...checkOuts].sort((a, b) => Number(a.id) - Number(b.id));

/** The hotels in the Schedule: name with number, and the names of the places below. */
const readSchedule = () =>
  app.run(`
    const hotels = {};
    let rows;
    for (const row of document.querySelectorAll("table tr")) {
      const heading = row.querySelector("button[aria-expanded] .font-bold");
      if (heading) hotels[heading.textContent] = rows = [];
      const [, name] = /^(.*), From Krossbooking$/.exec(row.getAttribute("aria-label")) ?? [];
      if (name) rows.push(name);
    }
    for (const names of Object.values(hotels)) names.sort();
    return hotels;`);

/** `hotels`: "Name (number of places)" with the names of the places. */
const expectInSchedule = async (dayName, hotels) => {
  const expected = Object.fromEntries(
    Object.entries(hotels).map(([title, names]) => [title, [...names].sort()]),
  );
  await app.click("Schedule");
  await app.click(dayName, "main");
  const isShown = async () => isDeepStrictEqual(await readSchedule(), expected);
  // The comparison below says what is different.
  await app.waitFor("the Schedule", isShown).catch(() => undefined);
  assert.deepEqual(await readSchedule(), expected);
};

/** Compares the cloud and the Schedule with the page that Krossbooking shows for a day. */
const checkDay = async (date) => {
  const expected = {};
  for (const { name, id, site } of HOTELS) {
    const page = site.pages.get(date.kb);
    const checkOuts = checkOutsOf(page);
    const { rooms, guests } = totalOf(page);
    assert.equal(checkOuts.length, rooms, "the test reads the page right");
    assert.equal(
      checkOuts.reduce((n, { leaving }) => n + leaving.guests, 0),
      guests,
    );
    const isSaved = () =>
      isDeepStrictEqual(byRoom(savedCheckOuts(id, date)), byRoom(checkOuts));
    await app
      .waitFor("the cloud", async () => isSaved())
      .catch(() => undefined);
    assert.deepEqual(byRoom(savedCheckOuts(id, date)), byRoom(checkOuts), name);
    expected[`${name} (${rooms})`] = checkOuts.map((c) => c.name).sort();
  }
  await expectInSchedule(date === today ? "Today" : "Tomorrow", expected);
};

const showPages = (site, pageOfToday, pageOfTomorrow) => {
  site.pages.set(today.kb, pageOfToday);
  site.pages.set(tomorrow.kb, pageOfTomorrow);
};

/** `accounts`: how many there are. A failure of one does not stop the others. */
const syncAll = async (accounts = HOTELS.length) => {
  await stage.openKrossbookingSettings();
  const asked = krossbooking.pageRequests.length + 2 * accounts;
  await app.click("Sync all now", KROSSBOOKING_SECTION);
  await app.waitFor(
    "every page",
    async () => krossbooking.pageRequests.length >= asked,
  );
  await app.see("Sync all now");
};

before(async () => {
  database.sql(
    `UPDATE public.app_state SET payload = payload || '{"employees": [{"id": "e_anna", "name": "Anna Example", "phone": "390000000001", "color_code": "#0d9488", "archived": false}]}'`,
  );
  await stage.open();
  ({ app } = stage);
  await stage.connectToSupabase();
  await stage.signIn();
});

after(() => stage.close());

test("an address that is not one of Krossbooking says so, and the owner can correct it", async () => {
  await stage.openKrossbookingSettings();
  await app.click("Add account", KROSSBOOKING_SECTION);
  await app.type("Krossbooking address", "https://example.com/admin");
  await app.click("Save and log in", KROSSBOOKING_SECTION);
  await app.see("This is not a Krossbooking address.");
  await app.click("Cancel", KROSSBOOKING_SECTION);
});

test("three hotels: address, login, and every check-out is in the Schedule", async () => {
  for (const { name, id, typed, pages, site } of HOTELS) {
    showPages(site, pages[0], pages[1]);
    krossbooking.hotel = site;
    await stage.openKrossbookingSettings();
    await stage.addAccount(name, typed);
    await krossbooking.whileOwnerLogsIn(() =>
      app.see(
        `${name}: Today: ${totalOf(pages[0]).rooms} jobs. Tomorrow: ${totalOf(pages[1]).rooms} jobs.`,
      ),
    );
    await app.see(`https://${id}.krossbooking.com`);
  }
  await stage.shot("20-three-hotels");
  await checkDay(today);
  await stage.shot("21-schedule-today");
  await checkDay(tomorrow);
});

test("every other saved day comes in the same way", async () => {
  const known = () => new Set(places().map((p) => p.id)).size;
  for (let i = 2; i < 5; i += 1) {
    for (const { pages, site } of HOTELS)
      showPages(site, pages[0], pages[i] ?? pages.at(-1));
    await syncAll();
    await checkDay(today);
    await checkDay(tomorrow);
  }
  const rooms = new Set(
    HOTELS.flatMap(({ id, pages }) =>
      pages.flatMap(checkOutsOf).map((c) => `${id} ${c.id}`),
    ),
  );
  assert.equal(known(), rooms.size, "one place for each room, and no doubles");
  const complaints = sentry.issues.filter(({ message }) =>
    /^Krossbooking/.test(message),
  );
  assert.deepEqual(complaints, []);
  assert.doesNotMatch(await app.text(), /not found in Krossbooking|CSV failed/);
});

/** The places in the report, for each hotel: name, "Out", "In" and "Guests". */
const readReport = (file) => {
  const [title, summary, ...texts] = readPdf(readFileSync(file)).flatMap(
    (page) => page.texts,
  );
  const hotels = {};
  let rows;
  while (texts.length > 0) {
    if (texts[1] === "Out") {
      // On a new page the hotel comes again, without the number of its places.
      const [hotel] = texts.splice(0, 4);
      rows = hotels[hotel.replace(/ \(\d+\)$/, "")] ??= [];
      continue;
    }
    // The number of the row, the name in one line or more, then the three columns.
    const out = texts.findIndex((text) => /^(–|\d\d:\d\d)$/.test(text));
    const [, ...row] = texts.splice(0, out + 3);
    rows.push([row.slice(0, -3).join(" "), ...row.slice(-3)]);
  }
  return { hotels, title: `${title} ${summary}` };
};

test("Places PDF has every check-out of the three hotels, as on Krossbooking's pages", async () => {
  const folder = join(app.data, "saved");
  mkdirSync(folder);
  await app.click("Schedule");
  await app.click("Today", "main");
  await app.click("Places PDF");
  await app.see("PDF saved:");
  await stage.shot("22-places-pdf");
  const [name, ...others] = readdirSync(folder);
  assert.deepEqual(others, []);
  assert.match(name, /^Places \d+ \w+ \d{4}\.pdf$/);

  const { hotels, title } = readReport(join(folder, name));
  const dateText = (iso) =>
    iso
      ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
        })
      : "–";
  let [count, sameDay] = [0, 0];
  for (const { name: hotel, id, site } of HOTELS) {
    const saved = new Map(
      jobs()
        .filter(
          ({ krossbooking: k }) =>
            k?.hotel_id === id && k.listed_on.includes(today.iso),
        )
        .map(({ place_name, krossbooking: k }) => [place_name, k]),
    );
    const expected = checkOutsOf(site.pages.get(today.kb)).map((checkOut) => {
      const { leaving, arriving, name: place } = checkOut;
      const next = saved.get(place);
      count += 1;
      sameDay += arriving ? 1 : 0;
      return [
        place,
        leaving.time ?? "–",
        arriving
          ? (arriving.time ?? "not given")
          : dateText(next.check_in_date),
        String((arriving ?? next).guests ?? "–"),
      ];
    });
    assert.deepEqual([...hotels[hotel]].sort(), expected.sort(), hotel);
  }
  assert.ok(count > 20, "more than one page");
  assert.match(
    title.replace(/\s+/g, " "),
    new RegExp(`${count} places · 3 hotels · ${sameDay} same-day`),
  );
});

test("the message to a cleaner: who, where, when, beds and pay, with emojis when the owner wants", async () => {
  // Real places with both times, tomorrow.
  const job = jobs().find(
    ({ krossbooking: k }) =>
      k.listed_on.includes(tomorrow.iso) && k.same_day && k.check_out,
  );
  assert.ok(job, "a same-day place with a check-out time");
  await app.click("Schedule");
  await app.click("Tomorrow", "main");
  await app.click(`Assign Anna Example to ${job.place_name}`);
  await app.waitFor("the tick in the cloud", async () =>
    jobs().some((j) => j.id === job.id && j.job_assignments.length === 1),
  );
  await app.click("Dashboard");
  await app.see("You earn tomorrow");
  await app.click("WhatsApp cleaners");
  await app.click("Send");
  /** The addresses that the normal browser got, one for each message. */
  const openedLinks = (count) =>
    app.waitFor(`${count} messages`, async () => {
      const links = readFileSync(join(app.data, "opened-links.txt"), "utf8");
      const urls = links.trim().split("\n");
      return urls.length === count && urls.map((link) => new URL(link));
    });
  await openedLinks(1);
  await app.tick("Include emojis");
  await app.click("Send");
  const messages = (await openedLinks(2)).map((url) => {
    assert.equal(url.origin + url.pathname, "https://api.whatsapp.com/send");
    assert.equal(url.searchParams.get("phone"), "390000000001");
    return url.searchParams.get("text");
  });
  await app.click("Close", "[role=dialog]");
  const { check_out, check_in_time, guests } = job.krossbooking;
  const { single_beds, double_beds } = jobs().find(({ id }) => id === job.id);
  const message = (cleaner, place) =>
    [
      `1. ${cleaner}`,
      `   ${place}, ${guests} ${guests === 1 ? "guest" : "guests"}`,
      `   Out ${check_out}, same-day check-in ${check_in_time ?? "time not given"}`,
      `   Beds: ${single_beds} single / ${double_beds} double`,
      "   Your pay: 0,00\u00a0€",
    ].join("\n");
  assert.ok(
    messages[0].includes(message("Anna Example", job.place_name)),
    messages[0],
  );
  assert.ok(
    messages[1].includes(message("👤 Anna Example", `🏠 ${job.place_name}`)),
    messages[1],
  );
});

test("Krossbooking changes its icons: the check-outs are there, with a mark and a red alert", async () => {
  const [one, two, three] = HOTELS;
  const site = new FakeHotel();
  site.rows.set(today.kb, []);
  site.rows.set(tomorrow.kb, [
    `1;;Suite Uno;Via Esempio 1;${tomorrow.iso} 15:00;2;;;`,
    `2;;Suite Due;Via Esempio 2;;;;;`,
    `3;;Suite Tre;Via Esempio 3;;;;;`,
  ]);
  for (const name of ["Suite Uno", "Suite Due"])
    site.leavingAt.set(name, "10:00");
  krossbooking.hotel = site;
  site.icons.guest = "fa-new-guest";
  site.icons.clock = "fa-new-clock";
  await stage.openKrossbookingSettings();
  await stage.addAccount("Changed", "demo-changed");
  await krossbooking.whileOwnerLogsIn(() =>
    app.see("Changed: Today: 0 jobs. Tomorrow: 3 jobs. 3 new places."),
  );
  await app.see("demo-changed: details not found in Krossbooking");
  // The list (CSV) has the check-in time of the first one, but no check-out time.
  await app.see("No check-out time in 2 places: class fa-clock-o not found.");
  await app.see(
    "No leaving guests in 3 places: class fa-user or fa-male not found.",
  );
  await app.click("Schedule");
  await app.click("Tomorrow", "main");
  await app.waitFor("the hotel in the Schedule", async () =>
    isDeepStrictEqual((await readSchedule())["Changed (3)"], [
      "Suite Due",
      "Suite Tre",
      "Suite Uno",
    ]),
  );
  const marks = await app.run(`
    return [...document.querySelectorAll('tr[aria-label^="Suite "]')].map((row) => [
      row.querySelector("p").textContent,
      row.querySelector("[role=img]")?.title,
      row.getBoundingClientRect().height,
    ]);`);
  const mark = (details) => `Not found in Krossbooking: ${details}`;
  assert.deepEqual(marks.map(([name, title]) => [name, title]).sort(), [
    ["Suite Due", mark("check-out time, leaving guests")],
    // Krossbooking does not give a time here, so nothing is missing.
    ["Suite Tre", mark("leaving guests")],
    ["Suite Uno", mark("check-out time, leaving guests")],
  ]);
  const [ordinary] = await app.run(`
    return [...document.querySelectorAll('tr[aria-label$=", From Krossbooking"]')]
      .filter((row) => !row.querySelector("[role=img]"))
      .map((row) => row.getBoundingClientRect().height);`);
  for (const [name, , height] of marks) assert.equal(height, ordinary, name);
  await stage.shot("22-details-not-found");

  // Another number of guests than the page's own is only told.
  Object.assign(site.icons, { guest: "fa-user", clock: "fa-clock-o" });
  site.wrongBy.guests = 1;
  await syncAll(HOTELS.length + 1);
  await app.see("The number of guests is not Krossbooking's total.");
  assert.doesNotMatch(await app.text(), /class fa-/);
  const due = () =>
    jobs().find((j) => j.place_name === "Suite Due").krossbooking;
  await app.waitFor("the time", async () => due().check_out === "10:00");
  assert.equal(due().unread, undefined);

  site.wrongBy.guests = 0;
  await syncAll(HOTELS.length + 1);
  await app.waitFor(
    "the end of the alert",
    async () =>
      !/not found in Krossbooking|Krossbooking's total/.test(await app.text()),
  );
  for (const hotel of [one, two, three])
    assert.ok(savedCheckOuts(hotel.id, tomorrow).length > 0);
});

test("a check-out that is missing stops only its own hotel, and changes nothing there", async () => {
  const [one, , three] = HOTELS;
  const before = JSON.stringify(savedCheckOuts(three.id, tomorrow));
  const complete = three.site.pages.get(tomorrow.kb);
  // One row loses its class, so Krossbooking's own number does not fit any more.
  three.site.pages.set(tomorrow.kb, complete.replace("rowdep", "row-dep"));
  one.site.pages.set(tomorrow.kb, one.pages[1]);
  await stage.openKrossbookingSettings();
  await app.click("Sync all now", KROSSBOOKING_SECTION);
  await app.see("Krossbooking sync failed");
  const { rooms } = totalOf(complete);
  await app.see(
    `Krossbooking's page says ${rooms} check-outs, but ArkaTasks read ${rooms - 1}.`,
  );
  await stage.shot("23-check-out-missing");
  await app.click("Later", "[role=dialog]");
  assert.equal(JSON.stringify(savedCheckOuts(three.id, tomorrow)), before);
  await app.waitFor(
    "the other hotel",
    async () =>
      savedCheckOuts(one.id, tomorrow).length === totalOf(one.pages[1]).rooms,
  );
  three.site.pages.set(tomorrow.kb, complete);
  await syncAll(HOTELS.length + 1);
});

test("the login window waits while the owner types, also after a wrong password", async () => {
  const before = JSON.stringify([places().length, jobs().length]);
  // All logins end at once.
  krossbooking.sessions.clear();
  await app.close();
  await app.open();
  await app.see("Krossbooking login failed");
  await app.see(`Krossbooking problem: ${HOTELS.length + 1} accounts`);
  // The pop-up is about one account after the other, and starts again at every failure.
  await sleep(1000);
  const popUp = "[role=dialog]";
  const popUpIsAbout = (name) => app.see(`Account: ${name}`);

  await popUpIsAbout("Account 1");
  krossbooking.hotel = HOTELS[0].site;
  await app.click("Log in again", popUp);
  await app.waitFor("the login page", async () => krossbooking.isLoginPageOpen);
  const asked = krossbooking.pageRequests.length;
  // Long enough for two more tries of the app.
  await sleep(12_000);
  assert.ok(krossbooking.pageRequests.length > asked, "the app tried again");
  assert.ok(krossbooking.isLoginPageOpen, "the window is still there");
  krossbooking.typed = "wrong";
  await app.waitFor(
    "a wrong password",
    async () => krossbooking.wrongPasswords > 0,
  );
  krossbooking.typed = null;
  await sleep(6000);
  assert.ok(krossbooking.isLoginPageOpen, "also after a wrong password");
  await krossbooking.whileOwnerLogsIn(() => popUpIsAbout("Account 2"));

  krossbooking.hotel = HOTELS[1].site;
  await app.click("Log in again", popUp);
  await krossbooking.whileOwnerLogsIn(() => popUpIsAbout("Account 3"));
  krossbooking.hotel = HOTELS[2].site;
  await app.click("Log in again", popUp);
  await krossbooking.whileOwnerLogsIn(() => popUpIsAbout("Changed"));
  await app.click("Later", popUp);

  await app.see("Changed: login failed");
  assert.equal(JSON.stringify([places().length, jobs().length]), before);
  for (const { id, site } of HOTELS)
    assert.deepEqual(
      byRoom(savedCheckOuts(id, today)),
      byRoom(checkOutsOf(site.pages.get(today.kb))),
    );
});

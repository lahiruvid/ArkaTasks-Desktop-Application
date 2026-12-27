import { expect, test, type Page } from "@playwright/test";
import {
  addKrossbookingPlace,
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";
import { ACCOUNT, untilSynced, useFakeDesktop } from "./support/fake-desktop";

type Row = Record<string, unknown>;

const EXPIRED = {
  login: true,
  message: "Krossbooking login expired, log in again.",
};

const row = (id: string, name: string, extra: Row = {}): Row => ({
  id,
  name,
  address: "Via Esempio 1",
  check_out: "",
  check_in: { date: day(0), time: "17:00" },
  guests: 5,
  beds_type: "",
  beds: null,
  notes: "",
  room_id: name.trim().toLowerCase(),
  guests_leaving: 2,
  same_day: true,
  is_listed: true,
  next_known: true,
  unread: [],
  ...extra,
});

/** A room that is on the cleaning page and not in Krossbooking's list (CSV). */
const pageOnly = (name: string): Row =>
  row("", name, {
    address: "",
    check_in: null,
    guests: null,
    same_day: false,
    is_listed: false,
    next_known: false,
  });

/** The cleaning lists of today and tomorrow. */
const lists = (today: Row[], tomorrow: Row[] = [], skipped = 0) => [
  {
    day: day(0),
    rows: today,
    skipped,
    not_found: [] as string[],
    warnings: [] as string[],
  },
  {
    day: day(1),
    rows: tomorrow,
    skipped: 0,
    not_found: [] as string[],
    warnings: [] as string[],
  },
];

const places = (cloud: FakeCloud) =>
  (cloud.appState?.payload.properties ?? []) as Row[];
const jobs = (cloud: FakeCloud) =>
  (cloud.appState?.payload.jobs ?? []) as Row[];

const settings = (page: Page) =>
  page.getByRole("region", { name: "Krossbooking" });

const accountCard = (page: Page, name: string) =>
  settings(page).getByRole("listitem", { name, exact: true });
const card = (page: Page, name: string) =>
  page.getByRole("listitem", { name, exact: true });
const popUp = (page: Page) => page.getByRole("dialog");
const alarm = (page: Page) =>
  page.getByRole("link", { name: /Fix it now/ }).filter({ visible: true });

/** The dashboard opens on tomorrow. */
const showToday = (page: Page) =>
  page.getByRole("button", { name: /^Today/ }).click();

/** A job in today's list, with the time of the next check-in. */
const kbJob = (check_in_time: string, guests: number | null = 4) => ({
  krossbooking: {
    check_in_date: day(0),
    check_in_time,
    listed_on: [day(0)],
    check_out: "",
    guests,
    beds_type: "",
    notes: "",
    changed_at: "2026-01-02T08:00:00.000Z",
  },
});

/** As if this computer was connected and synced yesterday. */
const connectedBefore = (page: Page) =>
  page.addInitScript(() => {
    const key = "arkatasks_krossbooking_sync";
    if (localStorage.getItem(key)) return;
    const goodAt = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    localStorage.setItem(
      key,
      JSON.stringify({ goodAt, triedOn: null, error: null })
    );
  });

test.describe("in the browser", () => {
  test("Settings says where the sync runs, without buttons", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "101", "Suite Uno");
    await page.goto("/settings/#krossbooking");
    const section = settings(page);
    await expect(section.getByRole("status")).toContainText(
      "sync runs in the ArkaTasks desktop app"
    );
    await expect(section.getByRole("status")).toContainText(
      "1 place from Krossbooking"
    );
    await expect(section.getByRole("button")).toHaveCount(0);
    await expect(section.locator("input")).toHaveCount(0);
    await expect(page.getByText("Desktop app", { exact: true })).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });

  test("Properties: name from Krossbooking, beds and prices from the owner", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "101", "Suite Uno");
    await page.goto("/properties/");
    await expect(
      page.getByText("Via Esempio 1").filter({ visible: true })
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Edit Suite Uno" })
      .filter({ visible: true })
      .click();
    const form = page.getByRole("dialog");
    await expect(form.getByText("comes from Krossbooking")).toBeVisible();
    await expect(form.getByLabel("Address")).toHaveValue("Via Esempio 1");

    await form.getByLabel("Owner", { exact: true }).click();
    await page.getByRole("option", { name: "Owner One" }).click();
    await form.getByLabel("Size").click();
    await page.getByRole("option", { name: "Bilocale", exact: true }).click();
    await form.getByLabel("Double beds").fill("2");
    await form.getByLabel("Owner pay").fill("80");
    await form.getByLabel("Employee pay").fill("40");
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect
      .poll(() => places(cloud).find((p) => p.name === "Suite Uno"))
      .toMatchObject({
        owner_amount: 80,
        double_beds: 2,
        address: "Via Esempio 1",
        external_source: "krossbooking",
        external_key: "kb:suite uno|via esempio 1",
      });
  });

  test("Properties: places that are there twice merge only after a yes", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "101", "Suite Uno");
    addKrossbookingPlace(cloud, "102", "suite uno ", {
      single_beds: 4,
      job_assignments: [
        { id: "a", employee_id: "e_anna", employee_name: "Anna Example" },
      ],
    });
    await page.goto("/properties/");
    await expect(
      page.getByText("1 place is here more than once")
    ).toBeVisible();
    await page.getByRole("button", { name: "Look and merge" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(places(cloud).filter((p) => p.merged_into)).toHaveLength(0);

    await page.getByRole("button", { name: "Look and merge" }).click();
    await dialog.getByRole("button", { name: "Merge 1 place" }).click();
    await expect(page.getByText("more than once")).toHaveCount(0);
    await expect
      .poll(() => places(cloud).filter((p) => p.merged_into).length)
      .toBe(1);
    expect(places(cloud)).toHaveLength(6);
    await expectNoSidewaysScroll(page);
  });

  test("the schedule: Krossbooking by check-in, then the owner's by his choice", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "101", "Alfa Suite", { ...kbJob("18:00") });
    addKrossbookingPlace(cloud, "102", "Zeta Suite", { ...kbJob("14:00") });
    addKrossbookingPlace(cloud, "103", "Not today", {
      date: day(-3),
      krossbooking: { ...kbJob("14:00").krossbooking, listed_on: [day(-3)] },
    });
    (cloud.appState?.payload.properties as Row[])[3].address = "A street";
    await page.goto(`/calendar/?date=${day(0)}`);
    await expect(page.getByText("3 of 6 places have cleaners")).toBeVisible();
    await expect(page.getByRole("rowheader")).toHaveText([
      /^From Krossbooking \(2\)/,
      // Nothing here knows the hotel of these older places.
      /^Hotel not known yet \(2\)2 same-day2 without cleaner/,
      /^Added by you \(4\)/,
    ]);
    const rows = () =>
      page
        .locator("tbody tr[aria-label]")
        .evaluateAll((all) => all.map((r) => r.getAttribute("aria-label")));
    const krossbooking = [
      "Zeta Suite, From Krossbooking",
      "Alfa Suite, From Krossbooking",
    ];
    expect(await rows()).toEqual([
      ...krossbooking,
      "Belvedere Loft, Added by you",
      "Casa Aurora, Added by you",
      "Corte Verde Apartment with a long name, Added by you",
      "Duomo Studio, Added by you",
    ]);

    const sortOwn = page.getByLabel("Sort by").nth(1);
    await sortOwn.selectOption({ label: "Address" });
    const byAddress = [...krossbooking, "Duomo Studio, Added by you"];
    expect((await rows()).slice(0, 3)).toEqual(byAddress);
    await page.reload();
    await expect(sortOwn).toHaveValue("address");
    expect((await rows()).slice(0, 3)).toEqual(byAddress);

    await page
      .getByRole("button", { name: "Assign Anna Example to Alfa Suite" })
      .click();
    await expect(page.getByText("4 of 6 places have cleaners")).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test("beds not set: the row and the card say so until there are beds", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const noBeds = { single_beds: 0, double_beds: 0 };
    addKrossbookingPlace(cloud, "101", "Suite Uno", {
      ...kbJob("14:00"),
      ...noBeds,
    });
    addKrossbookingPlace(cloud, "102", "Suite Due", {
      ...kbJob("15:00", null),
      ...noBeds,
    });
    await page.goto("/");
    await showToday(page);
    await expect(card(page, "Suite Uno")).toContainText("4 guests: set beds");
    await expect(card(page, "Suite Due")).not.toContainText("set beds");
    const soft = (name: string) =>
      card(page, name).evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(await soft("Suite Uno")).toBe("rgb(253, 241, 234)");
    expect(await soft("Suite Due")).toBe("rgb(233, 243, 244)");
    expect(await soft("Casa Aurora")).toBe("rgb(255, 255, 255)");
    await page.getByRole("button", { name: "1 place: check the beds" }).click();
    await expect(card(page, "Suite Uno")).toBeInViewport();

    await page.goto(`/calendar/?date=${day(0)}`);
    const row = page.getByRole("row", { name: "Suite Uno, From Krossbooking" });
    await expect(row).toContainText("4 guests: set beds");
    await page.getByLabel("Double beds · Suite Uno").fill("2");
    await expect(row).not.toContainText("set beds");
    await expect(row).toContainText("Same-day In 14:00");
    await expect(row).toContainText("4 guests");
    await expect
      .poll(() => jobs(cloud).find((j) => j.place_name === "Suite Uno"))
      .toMatchObject({ double_beds: 2 });
    // Only this day: the place's own beds stay.
    expect(places(cloud).find((p) => p.name === "Suite Uno")).toMatchObject({
      double_beds: 1,
    });
    await page.goto("/");
    await showToday(page);
    await expect(card(page, "Suite Uno")).toContainText("In 14:00 · 4 guests");
    await expect(page.getByText("check the beds")).toHaveCount(0);
  });

  test("a job planned for another day moves only after a yes", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const job = kbJob("14:00");
    addKrossbookingPlace(cloud, "101", "Suite Uno", {
      krossbooking: { ...job.krossbooking, listed_on: [day(0), day(1)] },
      job_assignments: [
        { id: "a", employee_id: "e_anna", employee_name: "Anna Example" },
      ],
    });
    await page.goto(`/calendar/?date=${day(1)}`);
    const tick = page.getByRole("button", {
      name: "Assign Bruno Example to Suite Uno",
    });
    await tick.click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Cancel" })
      .click();
    const saved = () => jobs(cloud).filter((j) => j.place_name === "Suite Uno");
    expect(saved()).toMatchObject([{ date: day(0) }]);
    await tick.click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Move to/ })
      .click();
    await expect
      .poll(saved)
      .toMatchObject([
        { date: day(1), job_assignments: [{ employee_id: "e_bruno" }] },
      ]);
  });

  test("too few beds for the guests: red until there are enough", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "101", "Suite Uno", {
      ...kbJob("14:00", 6),
      single_beds: 1,
      double_beds: 2,
    });
    await page.goto("/");
    await showToday(page);
    await expect(card(page, "Suite Uno")).toContainText("6 guests, beds for 5");
    await page.goto(`/calendar/?date=${day(0)}`);
    const row = page.getByRole("row", { name: "Suite Uno, From Krossbooking" });
    await expect(row).toContainText("6 guests, beds for 5");
    await page.getByLabel("Single beds · Suite Uno").fill("2");
    await expect(row).not.toContainText("beds for");
    await expect(row).toContainText("6 guests");
  });

  test("a row has all details, some, or none, and the whole note on hover", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const note =
      `Late arrival. ${"Leave the keys in the box. ".repeat(8)}`.trim();
    const add = (id: string, name: string, details: Row) =>
      addKrossbookingPlace(cloud, id, name, {
        krossbooking: { ...kbJob("16:00", 3).krossbooking, ...details },
      });
    add("1", "Suite Uno", { check_out: "10:00", notes: note });
    add("2", "Suite Due", { check_in_time: null });
    add("3", "Suite Tre", { check_in_date: day(4) });
    add("4", "Suite Zero", {
      check_in_date: null,
      check_in_time: null,
      guests: null,
    });
    await page.goto(`/calendar/?date=${day(0)}`);
    const lines = (name: string) =>
      page
        .getByRole("row", { name: `${name}, From Krossbooking` })
        .locator("td")
        .first()
        .locator("p")
        .allTextContents();
    await expect(page.getByText("Out 10:00 In 16:00")).toBeVisible();
    expect(await lines("Suite Uno")).toEqual([
      "Suite Uno",
      "Same-day Out 10:00 In 16:00",
      `3 guests · ${note}`,
    ]);
    expect((await lines("Suite Due"))[1]).toBe("Same-day Time not given");
    expect((await lines("Suite Tre"))[1]).toMatch(
      /^Out time not given · In \d+ \w+$/
    );
    expect(await lines("Suite Zero")).toEqual([
      "Suite Zero",
      "Out time not given",
      "",
    ]);
    const box = page.locator("tbody td div[title]").first();
    await expect(box).toHaveAttribute(
      "title",
      `Same-day check-in\nOut 10:00 · In 16:00\n3 guests · ${note}`
    );
    // Only one line of it shows.
    const noteLine = box.locator("p").nth(1);
    expect(
      await noteLine.evaluate((e) => [
        e.scrollWidth > e.clientWidth,
        e.clientHeight,
      ])
    ).toEqual([true, 10]);
    await expectNoSidewaysScroll(page);
  });

  test("a job that Krossbooking took back says so", async ({ page }) => {
    const cloud = await useFakeCloud(page);
    const { krossbooking } = kbJob("14:00", 9);
    addKrossbookingPlace(cloud, "101", "Suite Uno", {
      date: day(1),
      krossbooking: { ...krossbooking, listed_on: [], removed_from: [day(1)] },
      job_assignments: [
        { id: "a", employee_id: "e_anna", employee_name: "Anna Example" },
      ],
    });
    await page.goto("/");
    const text = "No longer in Krossbooking";
    await expect(card(page, "Suite Uno")).toContainText(text);
    await expect(card(page, "Suite Uno")).not.toContainText("beds for");
    await page.goto("/calendar/");
    await expect(
      page.getByRole("row", { name: "Suite Uno, From Krossbooking" })
    ).toContainText(text);
  });

  test("the Krossbooking section is there without any place", async ({
    page,
  }) => {
    await useFakeCloud(page);
    await page.goto("/calendar/");
    await expect(page.getByRole("rowheader")).toHaveText([
      /^From Krossbooking \(0\)/,
      /^Added by you \(4\)/,
    ]);
    await expect(
      page.getByText("The ArkaTasks app on the computer brings them here.")
    ).toBeVisible();
  });
});

test.describe("in the desktop app", () => {
  test("log in, then the places and jobs are there", async ({ page }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    desktop.commands.kb_connect = () =>
      lists(
        [
          row("101", "Suite Uno", {
            check_out: "10:00",
            beds_type: "2 double?",
            notes: "<img src=x onerror=alert(1)> Late key",
          }),
        ],
        [row("102", "Suite Due", { check_in: { date: day(4), time: null } })],
        1
      );
    desktop.commands.kb_sync = desktop.commands.kb_connect;
    await page.goto("/settings/#krossbooking");
    const account = accountCard(page, "Account 1");
    await expect(account).toContainText("Not logged in yet");
    await expect(account.getByRole("button", { name: "Sync now" })).toHaveCount(
      0
    );
    await account.getByRole("button", { name: "Log in" }).click();
    await expect(settings(page).getByRole("status").first()).toHaveText(
      "Account 1: Today: 1 job. Tomorrow: 1 job. 2 new places. 1 row could not be read and was left out."
    );
    await expect(account).toContainText("Connected");
    await expect(account).toContainText("Last good sync:");
    await expect(settings(page).locator("input[type=password]")).toHaveCount(0);
    expect(desktop.calls.find((c) => c.command === "kb_connect")?.args).toEqual(
      { accountId: "first", today: day(0) }
    );
    await expect.poll(() => places(cloud).length).toBe(6);
    expect(jobs(cloud).find((j) => j.place_name === "Suite Due")).toMatchObject(
      {
        date: day(1),
        status: "pending",
        job_assignments: [],
      }
    );

    // Today: Suite Uno waits for a cleaner and for its beds.
    await page.goto("/");
    await expect(card(page, "Suite Due")).toBeVisible();
    await showToday(page);
    const uno = card(page, "Suite Uno");
    await expect(uno).toContainText("In 17:00 · 5 guests");
    await expect(uno).toContainText("Out 10:00");
    await expect(uno).toContainText("Same-day check-in");
    await expect(uno).toContainText("2 double?");
    await expect(uno).toContainText("5 guests: set beds");
    await expect(uno).toContainText("No cleaner yet");
    await expect(card(page, "Suite Due")).toHaveCount(0);

    // The list's text is shown as text, never as HTML.
    await expect(uno).toContainText("<img src=x onerror=alert(1)> Late key");
    await page.goto(`/calendar/?date=${day(0)}`);
    await page.getByRole("button", { name: "Details · Suite Uno" }).click();
    await expect(page.getByRole("dialog")).toContainText(
      "<img src=x onerror=alert(1)> Late key"
    );
    await expect(page.locator("img[src=x]")).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });

  test("Sync now twice makes no doubles, also with other IDs", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    let id = 0;
    desktop.commands.kb_sync = () =>
      lists([row(String(++id), "Suite Uno")], [row(String(++id), "Suite Uno")]);
    await page.goto("/settings/#krossbooking");
    for (let i = 0; i < 2; i++) {
      await accountCard(page, "Account 1")
        .getByRole("button", { name: "Sync now" })
        .click();
      await expect(settings(page).getByRole("status").first()).toHaveText(
        "Account 1: Today: 1 job. Tomorrow: 1 job."
      );
    }
    await expect.poll(() => places(cloud).length).toBe(5);
    // Guests leave on both days: two cleanings.
    expect(jobs(cloud).filter((j) => j.place_name === "Suite Uno").length).toBe(
      2
    );
  });

  test("syncs every time the app opens, and shows the old data meanwhile", async ({
    page,
  }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => lists([], [row("101", "Suite Uno")]);
    const syncs = () => desktop.calls.filter((c) => c.command === "kb_sync");
    await page.goto("/");
    await expect(card(page, "Suite Uno")).toBeVisible();
    expect(syncs().map((c) => c.args)).toEqual([
      { accountId: "first", today: day(0) },
    ]);
    let finish = () => {};
    desktop.commands.kb_sync = () =>
      new Promise((done) => {
        finish = () =>
          done(lists([], [row("1", "Suite Uno"), row("2", "Suite Due")]));
      });
    await page.reload();
    // The sync still runs, and the page is there and works.
    await expect(card(page, "Suite Uno")).toBeVisible();
    await expect.poll(() => syncs().length).toBe(2);
    await expect(card(page, "Suite Due")).toHaveCount(0);
    await showToday(page);
    await page.getByRole("button", { name: /^Tomorrow/ }).click();
    finish();
    await expect(card(page, "Suite Due")).toBeVisible();
    expect(desktop.calls.map((c) => c.command)).toContain("heartbeat");
  });

  test("tomorrow's section: not synced, failed, empty, and other days", async ({
    page,
  }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    let accounts = [ACCOUNT];
    desktop.commands.kb_settings_get = () => ({ accounts });
    const line = page.locator("tbody").first().locator("tr").nth(1);
    const headings = page.getByRole("rowheader");
    const sections = [/^From Krossbooking \(0\)/, /^Added by you \(4\)/];

    // Nobody has logged in on this computer yet.
    await page.goto("/calendar/");
    await expect(headings).toHaveText(sections);
    await expect(line).toContainText("Not logged in yet");

    // Version 1.0.2 synced only today's list.
    await page.evaluate(
      ([today]) =>
        localStorage.setItem(
          "arkatasks_krossbooking_accounts",
          JSON.stringify({
            first: {
              goodAt: new Date().toISOString(),
              triedOn: today,
              error: null,
              rows: { [today]: 3 },
            },
          })
        ),
      [day(0)]
    );
    let finish = () => {};
    desktop.commands.kb_sync = () =>
      new Promise((done) => (finish = () => done(lists([], []))));
    await page.reload();
    await expect(headings).toHaveText(sections);
    await expect(line).toContainText("Not synced yet");
    const syncing = headings.first().getByRole("button", { name: "Syncing…" });
    await expect(syncing).toBeDisabled();
    finish();
    await expect(line).toContainText(/^Krossbooking has no cleanings for \d+ /);

    // Two accounts: each one says its own.
    desktop.commands.kb_sync = () => lists([], []);
    accounts = [ACCOUNT, { ...ACCOUNT, id: "second", name: "City centre" }];
    desktop.commands.kb_connect = () => [
      lists([])[0],
      {
        day: day(1),
        error: { login: false, message: "Krossbooking is busy." },
      },
    ];
    // After the login the sync of the start would sync the second account as well, and the
    // pop-up closes when that works.
    await untilSynced(desktop, () => page.reload());
    await line.getByRole("button", { name: "Log in" }).click();
    await expect(popUp(page)).toContainText("Krossbooking is busy.");
    await popUp(page).getByRole("button", { name: "Later" }).click();
    await expect(headings).toHaveText(sections);
    await expect(line).toContainText(
      /Account 1: Krossbooking has no cleanings for/
    );
    await expect(line.getByRole("alert")).toContainText(
      /City centre: sync failed. Its places for \d+ \w+ are missing/
    );
    // Only tomorrow failed.
    await showToday(page);
    await expect(line).toContainText(/City centre: Krossbooking has no clean/);
    await expect(line.getByRole("alert")).toHaveCount(0);

    desktop.commands.kb_sync = () => lists([], [row("1", "Suite Uno")]);
    await page.getByRole("button", { name: /^Tomorrow/ }).click();
    await headings.first().getByRole("button", { name: "Sync now" }).click();
    await expect(
      page.getByRole("row", { name: "Suite Uno, From Krossbooking" })
    ).toBeVisible();

    await page.getByLabel("Another date").fill(day(3));
    await expect(line).toContainText(/Krossbooking's list for .* comes on /);
    await page.getByLabel("Another date").fill(day(-3));
    await expect(line).toContainText(/No Krossbooking list was saved for /);
    await expect(headings.first()).toHaveText(/^From Krossbooking \(0\)/);
    await expectNoSidewaysScroll(page);
  });

  test("a failed login: pop-up at every start and the side menu, until it works", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => {
      throw EXPIRED;
    };
    for (const start of [() => page.goto("/"), () => page.reload()]) {
      await start();
      await expect(popUp(page)).toContainText("Krossbooking login failed");
      await expect(popUp(page)).toContainText("Account: Account 1");
      await expect(popUp(page)).toContainText("Today");
      await expect(popUp(page)).toContainText("Tomorrow");
    }
    await expectNoSidewaysScroll(page);
    await popUp(page).getByRole("button", { name: "Later" }).click();
    await expect(popUp(page)).toHaveCount(0);
    expect(places(cloud)).toHaveLength(4);
    // Not on the dashboard itself, but in the menu on every page.
    await expect(page.getByRole("main")).not.toContainText("login failed");
    await expect(alarm(page)).toContainText("Account 1: login failed");
    await page.goto("/reports/");
    await expect(popUp(page)).toBeVisible();
    await popUp(page).getByRole("button", { name: "Close" }).click();
    await alarm(page).click();
    const account = accountCard(page, "Account 1");
    await expect(account).toContainText("Login failed");
    await expect(account).toContainText(EXPIRED.message);

    desktop.commands.kb_connect = () => lists([row("101", "Suite Uno")]);
    await account.getByRole("button", { name: "Log in again" }).click();
    await expect(account).toContainText("Connected");
    await expect(alarm(page)).toHaveCount(0);
    desktop.commands.kb_sync = desktop.commands.kb_connect;
    await page.goto("/");
    await showToday(page);
    await expect(card(page, "Suite Uno")).toBeVisible();
    await expect(popUp(page)).toHaveCount(0);
  });

  test("logging in again works from the pop-up", async ({ page }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => {
      throw EXPIRED;
    };
    desktop.commands.kb_connect = () => lists([row("101", "Suite Uno")]);
    await page.goto("/");
    await popUp(page).getByRole("button", { name: "Log in again" }).click();
    await expect(popUp(page)).toHaveCount(0);
    await expect(alarm(page)).toHaveCount(0);
    await showToday(page);
    await expect(card(page, "Suite Uno")).toBeVisible();
  });

  test("an unreadable list says so, and an empty one is no failure", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "101", "Suite Uno");
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => {
      throw { login: false, message: "Krossbooking sent something else." };
    };
    await page.goto("/");
    await expect(popUp(page)).toContainText("Krossbooking sync failed");
    await expect(popUp(page)).toContainText(
      "Krossbooking sent something else."
    );
    await expect(page.getByText("has no cleanings")).toHaveCount(0);

    desktop.commands.kb_sync = () => lists([], [row("1", "Suite Due")]);
    await popUp(page).getByRole("button", { name: "Sync now" }).click();
    await expect(popUp(page)).toHaveCount(0);
    await expect(alarm(page)).toHaveCount(0);
    await showToday(page);
    await expect(
      page.getByText(/Krossbooking has no cleanings for/)
    ).toBeVisible();
    // What was there stays.
    await expect(card(page, "Suite Uno")).toBeVisible();
    await page.getByRole("button", { name: /^Tomorrow/ }).click();
    await expect(page.getByText("has no cleanings")).toHaveCount(0);
  });

  test("the Schedule has a group for each hotel, with the owner's name for it", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    const station = {
      id: "a7c2",
      name: "Station area",
      hotel_id: "demo-station",
    };
    let accounts = [ACCOUNT, station];
    desktop.commands.kb_settings_get = () => ({ accounts });
    desktop.commands.kb_account_save = ({ id, account }) => {
      const { name } = account as Record<string, string>;
      accounts = accounts.map((a) => (a.id === id ? { ...a, name } : a));
      return { accounts };
    };
    // Both hotels have a room with the same name and number.
    const camera = row("1", "Camera 1", { room_id: "1" });
    desktop.commands.kb_sync = ({ accountId }) =>
      accountId === station.id
        ? lists([{ ...camera, address: "Via Stazione 2" }])
        : lists([camera, row("2", "Suite Uno", { same_day: false })]);
    desktop.commands.kb_connect = desktop.commands.kb_sync;
    await page.goto("/settings/#krossbooking");
    const card = accountCard(page, "Station area");
    await card.getByRole("button", { name: "Log in" }).click();
    await expect(card).toContainText("Connected");
    await accountCard(page, "Account 1")
      .getByRole("button", { name: "Change" })
      .click();
    const form = settings(page).getByRole("form");
    await form.getByLabel("Name").fill("City centre");
    await form.getByRole("button", { name: "Save account" }).click();
    await expect(accountCard(page, "City centre")).toBeVisible();

    await page.goto(`/calendar/?date=${day(0)}`);
    await expect(page.getByRole("rowheader")).toHaveText([
      /^From Krossbooking \(3\)/,
      /^City centre \(2\)demo-hotel1 same-day2 without cleaner$/,
      /^Station area \(1\)demo-station1 same-day1 without cleaner$/,
      /^Added by you \(4\)/,
    ]);
    await expect(
      page.getByRole("row", { name: "Camera 1, From Krossbooking" })
    ).toHaveCount(2);
    await expectNoSidewaysScroll(page);
    // For the other devices, which do not know this computer's accounts.
    await expect
      .poll(() => cloud.appState?.payload.krossbooking_hotels)
      .toMatchObject({
        "demo-hotel": { name: "City centre" },
        "demo-station": { name: "Station area" },
      });
    const saved = (name: string) =>
      places(cloud).filter((p) => p.name === name);
    expect(
      saved("Camera 1")
        .map((p) => p.external_hotel)
        .sort()
    ).toEqual(["demo-hotel", "demo-station"]);
  });

  test("several accounts: add, sync all, one fails, remove", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    let accounts = [ACCOUNT];
    const saved = () => ({ accounts });
    desktop.commands.kb_settings_get = saved;
    desktop.commands.kb_account_save = ({ id, account: form }) => {
      const { name, address } = form as Record<string, string>;
      if (address === "example.com")
        throw "This is not a Krossbooking address.";
      const account = {
        id: String(id ?? "second"),
        name,
        hotel_id: "demo-centre",
      };
      accounts = [...accounts.filter((a) => a.id !== account.id), account];
      return saved();
    };
    desktop.commands.kb_account_remove = ({ id }) => {
      accounts = accounts.filter((a) => a.id !== id);
      return saved();
    };
    desktop.commands.kb_sync = () => lists([row("1", "Suite Uno")]);
    // The same room and address in both accounts is one place.
    desktop.commands.kb_connect = () =>
      lists([row("9", "suite uno "), row("10", "Loft Centro")]);
    await page.goto("/settings/#krossbooking");
    const section = settings(page);
    await section.getByRole("button", { name: "Add account" }).click();
    const form = section.getByRole("form", { name: "Add account" });
    await form.getByLabel("Name").fill("City centre");
    const save = form.getByRole("button", { name: "Save and log in" });
    await expect(save).toBeDisabled();
    await form.getByLabel("Krossbooking address").fill("example.com");
    await save.click();
    await expect(form.getByRole("alert")).toContainText("not a Krossbooking");
    await form
      .getByLabel("Krossbooking address")
      .fill("https://demo-centre.krossbooking.com/");
    await save.click();
    const centre = accountCard(page, "City centre");
    await expect(centre).toContainText("Connected");
    expect(desktop.calls.find((c) => c.command === "kb_connect")?.args).toEqual(
      { accountId: "second", today: day(0) }
    );
    await expect.poll(() => places(cloud).length).toBe(6);

    // One account fails: the other one still syncs, and only the bad one is marked.
    desktop.commands.kb_sync = ({ accountId }) => {
      if (accountId === "second") throw EXPIRED;
      return lists([row("1", "Suite Uno"), row("2", "Suite Due")]);
    };
    await section.getByRole("button", { name: "Sync all now" }).click();
    await expect(popUp(page)).toContainText("Account: City centre");
    await expect(popUp(page)).toContainText("Your other accounts work");
    await popUp(page).getByRole("button", { name: "Later" }).click();
    await expect(centre).toContainText("Login failed");
    await expect(accountCard(page, "Account 1")).toContainText("Connected");
    await expect(alarm(page)).toContainText("City centre: login failed");
    await expect.poll(() => places(cloud).length).toBe(7);
    await expectNoSidewaysScroll(page);

    await centre.getByRole("button", { name: "Remove" }).click();
    await popUp(page).getByRole("button", { name: "Remove account" }).click();
    await expect(centre).toHaveCount(0);
    await expect(alarm(page)).toHaveCount(0);
    expect(places(cloud)).toHaveLength(7);
    await page.goto(`/calendar/?date=${day(1)}`);
    await expect(
      page.getByRole("row", { name: "Loft Centro, Added by you" })
    ).toBeVisible();
  });

  test("Sync now is in the section on every day, with the last sync", async ({
    page,
  }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => lists([row("1", "Suite Uno")]);
    const heading = page.getByRole("rowheader").first();
    const syncs = () => desktop.calls.filter((c) => c.command === "kb_sync");
    const open = (offset: number) =>
      untilSynced(desktop, () => page.goto(`/calendar/?date=${day(offset)}`));
    for (const offset of [-3, 0, 1, 3]) {
      await open(offset);
      await expect(heading).toContainText(/Last sync: today, \d\d:\d\d/);
      await expect(
        heading.getByRole("button", { name: "Sync now" })
      ).toBeEnabled();
    }
    // The owner has just chosen himself for another room in Krossbooking.
    desktop.commands.kb_sync = () =>
      lists([row("1", "Suite Uno")], [row("2", "Suite Due")]);
    await open(1);
    await expect(
      page.getByRole("row", { name: "Suite Due, From Krossbooking" })
    ).toBeVisible();
    const before = syncs().length;
    await heading.getByRole("button", { name: "Sync now" }).click();
    await expect.poll(() => syncs().length).toBe(before + 1);
    await expectNoSidewaysScroll(page);
  });

  test("details that are not found: the places are there, with a mark and a red alert", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    const unread = ["guests-leaving", "check-out", "guests-arriving"];
    const nothing = { guests: null, guests_leaving: null };
    const reply = lists([
      row("1", "Suite Uno", { check_out: "10:00" }),
      row("2", "Suite Due", { ...nothing, unread }),
    ]);
    reply[1].warnings = ["guests-differ", "csv-failed"];
    desktop.commands.kb_sync = () => reply;
    await untilSynced(desktop, () => page.goto(`/calendar/?date=${day(0)}`));
    const alerts = page
      .getByRole("status")
      .filter({ hasText: ACCOUNT.hotel_id, visible: true });
    await expect(alerts).toHaveText([
      "demo-hotel: details not found in Krossbooking" +
        "No check-out time in 1 place: class fa-clock-o not found." +
        "No leaving guests in 1 place: class fa-user or fa-male not found." +
        "No next guests in 1 place: class fa-user or fa-male not found." +
        "The number of guests is not Krossbooking's total." +
        "All check-outs are in the Schedule.",
      "demo-hotel: the CSV failed" +
        "All check-outs are in the Schedule. The address or the note of a place can be missing.",
    ]);
    const rowOf = (name: string) =>
      page.getByRole("row", { name: `${name}, From Krossbooking` });
    await expect(
      rowOf("Suite Due").getByRole("img", {
        name: "Not found in Krossbooking: check-out time, leaving guests, next guests",
      })
    ).toBeVisible();
    await expect(rowOf("Suite Uno").getByRole("img")).toHaveCount(0);
    const heights = await Promise.all(
      ["Suite Uno", "Suite Due"].map(
        async (name) => (await rowOf(name).boundingBox())?.height
      )
    );
    expect(heights[0]).toBe(heights[1]);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect
      .poll(() => jobs(cloud).filter((job) => job.krossbooking).length)
      .toBe(2);
    await expectNoSidewaysScroll(page);

    desktop.commands.kb_sync = () =>
      lists([row("1", "Suite Uno"), row("2", "Suite Due")]);
    await untilSynced(desktop, () => page.reload());
    await expect(alerts).toHaveCount(0);
    await expect(rowOf("Suite Due").getByRole("img")).toHaveCount(0);
  });

  test("a cleaning page that does not add up changes nothing and gives the alert", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "101", "Suite Uno", { ...kbJob("14:00") });
    const before = JSON.stringify([places(cloud), jobs(cloud)]);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    const message =
      "Krossbooking's page says 4 check-outs, but ArkaTasks read 3.";
    desktop.commands.kb_sync = () =>
      [day(0), day(1)].map((d) => ({
        day: d,
        error: { login: false, message },
      }));
    await page.goto(`/calendar/?date=${day(0)}`);
    await expect(popUp(page)).toContainText("Krossbooking sync failed");
    await expect(popUp(page)).toContainText(message);
    await popUp(page).getByRole("button", { name: "Later" }).click();
    await expect(page.locator("tbody [role=alert]")).toContainText(
      "Account 1: sync failed."
    );
    await expect(alarm(page)).toBeVisible();
    await expect(
      page.getByRole("row", { name: "Suite Uno, From Krossbooking" })
    ).toBeVisible();
    expect(JSON.stringify([places(cloud), jobs(cloud)])).toBe(before);
  });

  test("a room that is not on the cleaning page is named, without a job", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => {
      const [today, tomorrow] = lists([row("1", "Suite Uno")]);
      return [{ ...today, not_found: ["Suite Tre"] }, tomorrow];
    };
    const text = "No job for Suite Tre: not found on the cleaning page";
    await page.goto(`/calendar/?date=${day(0)}`);
    await expect(page.getByText(text)).toBeVisible();
    await expect(
      page.getByRole("row", { name: "Suite Uno, From Krossbooking" })
    ).toBeVisible();
    await page.getByRole("button", { name: /^Tomorrow/ }).click();
    await expect(page.getByText(text)).toHaveCount(0);
    expect(places(cloud).some((p) => p.name === "Suite Tre")).toBe(false);
    await page.goto("/settings/#krossbooking");
    await accountCard(page, "Account 1")
      .getByRole("button", { name: "Sync now" })
      .click();
    await expect(settings(page).getByRole("status").first()).toContainText(
      text
    );
  });

  test("a room that only the cleaning page has is a job, with unknown next guests", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () =>
      lists([row("1", "Suite Uno"), pageOnly("Suite Due")]);
    await page.goto(`/calendar/?date=${day(0)}`);
    await expect(page.getByText("From Krossbooking (2)")).toBeVisible();
    const suite = page.getByRole("row", {
      name: "Suite Due, From Krossbooking",
    });
    await expect(suite).toContainText("Out time not given");
    await expect(suite).toContainText("Next guests not known yet");
    // The turnover comes first.
    await expect(
      page.getByRole("row", { name: /From Krossbooking$/ }).first()
    ).toContainText("Suite Uno");
    await expectNoSidewaysScroll(page);
    await suite.getByRole("button", { name: /details/i }).click();
    const facts = page.getByRole("region", { name: "From Krossbooking" });
    await expect(facts).toContainText("Next guestsNot known yet");
    await expect(facts).not.toContainText("Nobody booked yet");

    await page.goto("/");
    await showToday(page);
    await expect(card(page, "Suite Due")).toContainText(
      "Next guests not known yet"
    );
    await expect
      .poll(() => places(cloud).filter((p) => p.name === "Suite Due"))
      .toMatchObject([{ external_room_id: "suite due" }]);
  });

  test("Settings has no operator: every departure of the account is a job", async ({
    page,
  }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => lists([]);
    await page.goto("/settings/#krossbooking");
    const account = accountCard(page, "Account 1");
    await expect(account).toContainText("demo-hotel.krossbooking.com");
    await account.getByRole("button", { name: "Change" }).click();
    const form = settings(page).getByRole("form");
    await expect(form.getByRole("textbox")).toHaveCount(2);
    await expect(
      form.getByRole("button", { name: "Save account" })
    ).toBeEnabled();
    await expect(settings(page).getByText(/operator/i)).toHaveCount(0);
  });

  test("update address and Sentry DSN: checked, saved, then restart", async ({
    page,
  }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await page.goto("/settings/#connection");
    const section = page.getByRole("region", { name: "App connection" });
    await section.getByLabel("Update address").fill("http://example.test/x");
    await expect(section.getByRole("alert")).toContainText("https://");
    await expect(
      section.getByRole("button", { name: "Save desktop settings" })
    ).toBeDisabled();
    await section.getByLabel("Update address").fill("https://example.test/x");
    await section
      .getByRole("button", { name: "Save desktop settings" })
      .click();
    await expect(
      section.getByText("Saved, restart the app to use it.")
    ).toBeVisible();
    await section.getByRole("button", { name: "Restart now" }).click();
    await expect
      .poll(() => desktop.calls.map((c) => c.command))
      .toContain("app_restart");
  });

  test("shows when an update is being installed", async ({ page }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(async () => {
      await desktop.emit("update-status", {
        state: "installing",
        new_version: "1.1.0",
        last_check: null,
      });
      await expect(page.getByText("Installing version 1.1.0")).toBeVisible({
        timeout: 500,
      });
    }).toPass();
  });
});

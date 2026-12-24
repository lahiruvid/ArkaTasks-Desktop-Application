import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import { day, useFakeCloud, type FakeCloud } from "./support/fake-cloud";
import { useFakeDesktop } from "./support/fake-desktop";

type Row = Record<string, unknown>;

const HOTEL = "demo-hotel";
/** Both open the same hotel. Each computer has made its own id for the account. */
const OFFICE = { id: "a7c2-office", name: "City centre", hotel_id: HOTEL };
const LAPTOP = { id: "b1f0-laptop", name: "Account 1", hotel_id: HOTEL };

/** A room that only the cleaning page has: no address tells what it is. */
const room = (number: number, extra: Row = {}): Row => ({
  id: "",
  name: `Camera ${number}`,
  address: "",
  check_out: "",
  check_in: null,
  guests: null,
  beds_type: "",
  beds: null,
  notes: "",
  room_id: `${number}`,
  guests_leaving: 2,
  same_day: false,
  is_listed: false,
  next_known: false,
  ...extra,
});

type Computer = {
  page: Page;
  /** What Krossbooking has for today and for tomorrow. */
  lists: { today: Row[]; tomorrow: Row[] };
  sync: () => Promise<void>;
};

async function computer(
  browser: Browser,
  baseURL: string | undefined,
  /** Null: nobody has logged in to Krossbooking on this computer. */
  account: typeof OFFICE | null,
  shared?: FakeCloud
): Promise<Computer & { cloud: FakeCloud }> {
  const context = await browser.newContext({
    baseURL,
    locale: "en-GB",
    timezoneId: "Europe/Rome",
    viewport: { width: 1280, height: 820 },
  });
  const page = await context.newPage();
  const cloud = await useFakeCloud(page, { shared });
  const desktop = await useFakeDesktop(page);
  const lists: Computer["lists"] = { today: [], tomorrow: [] };
  desktop.commands.kb_settings_get = () => ({
    accounts: account ? [account] : [],
  });
  desktop.commands.kb_sync = () =>
    [lists.today, lists.tomorrow].map((rows, i) => ({
      day: day(i),
      rows,
      skipped: 0,
      not_found: [],
    }));
  // Logged in and synced yesterday, so the app syncs by itself when it opens.
  await page.addInitScript((id) => {
    const key = "arkatasks_krossbooking_accounts";
    if (!id || localStorage.getItem(key)) return;
    const goodAt = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    localStorage.setItem(
      key,
      JSON.stringify({ [id]: { goodAt, triedOn: null, error: null, rows: {} } })
    );
  }, account?.id);
  const syncs = () =>
    desktop.calls.filter((c) => c.command === "kb_saved").length;
  const sync = async () => {
    const before = syncs();
    await page.reload();
    await expect.poll(syncs).toBeGreaterThan(before);
  };
  return { page, lists, sync, cloud };
}

const rooms = (cloud: FakeCloud, name = /^Camera/) =>
  (cloud.appState?.payload.properties as Row[]).filter(
    (p) => name.test(String(p.name)) && !p.merged_into
  );
const jobsOf = (cloud: FakeCloud, date: string) =>
  (cloud.appState?.payload.jobs as Row[]).filter(
    (j) =>
      /^Camera/.test(String(j.place_name)) &&
      (j.krossbooking as { listed_on: string[] }).listed_on.includes(date)
  );
const openDay = (page: Page, offset: number) =>
  page.goto(`/calendar/?date=${day(offset)}`);
const camera = (page: Page): Locator =>
  page.getByRole("row", { name: /^Camera \d, From Krossbooking$/ });

test.beforeEach(({ isMobile }) =>
  test.skip(isMobile, "the desktop app, twice")
);

test("open at the same time and sync the same hotel: every room once", async ({
  browser,
  baseURL,
}) => {
  const office = await computer(browser, baseURL, OFFICE);
  const { cloud } = office;
  const laptop = await computer(browser, baseURL, LAPTOP, cloud);
  const lists = { today: [room(1), room(2)], tomorrow: [room(1), room(3)] };
  Object.assign(office.lists, lists);
  Object.assign(laptop.lists, lists);
  await Promise.all([openDay(office.page, 0), openDay(laptop.page, 0)]);
  for (const { page } of [office, laptop]) {
    await expect(camera(page)).toHaveCount(2);
    await expect(page.getByRole("rowheader").nth(1)).toContainText("(2)");
  }
  // Both sync again, one after the other.
  await office.sync();
  await laptop.sync();
  await office.sync();
  await expect.poll(() => rooms(cloud).length).toBe(3);
  expect(rooms(cloud).map((p) => p.external_hotel)).toEqual(
    Array(3).fill(HOTEL)
  );
  expect(jobsOf(cloud, day(0))).toHaveLength(2);
  expect(jobsOf(cloud, day(1))).toHaveLength(2);
  for (const { page } of [office, laptop]) {
    await openDay(page, 0);
    await expect(camera(page)).toHaveCount(2);
  }
  // Both call the hotel the same.
  const headings = await Promise.all(
    [office, laptop].map(({ page }) =>
      page.getByRole("rowheader").nth(1).innerText()
    )
  );
  expect(headings[0]).toBe(headings[1]);
});

test("a double from version 1.0.5 is merged once and stays merged", async ({
  browser,
  baseURL,
}) => {
  const office = await computer(browser, baseURL, OFFICE);
  const { cloud } = office;
  const payload = cloud.appState?.payload as { properties: Row[] };
  // Version 1.0.5 knew only the account of each computer.
  for (const account of [OFFICE, LAPTOP])
    payload.properties.push({
      ...payload.properties[0],
      id: `kb_${account.id}`,
      name: "Camera 1",
      address: "",
      external_source: "krossbooking",
      external_key: "kb:camera 1|",
      external_account: account.id,
      external_room_id: "1",
    });
  const laptop = await computer(browser, baseURL, LAPTOP, cloud);
  office.lists.today = [room(1)];
  laptop.lists.today = [room(1)];
  await office.page.goto("/properties/");
  await office.page.getByRole("button", { name: "Look and merge" }).click();
  // Only the laptop can say in which hotel its copy is, so the owner has to tick it.
  await office.page.getByRole("checkbox", { name: "Camera 1" }).check();
  await office.page.getByRole("button", { name: "Merge 1 place" }).click();
  await expect.poll(() => rooms(cloud).length).toBe(1);

  await laptop.page.goto("/");
  await laptop.sync();
  await office.sync();
  await laptop.sync();
  expect(rooms(cloud)).toMatchObject([
    { external_source: "krossbooking", external_hotel: HOTEL },
  ]);
  expect(jobsOf(cloud, day(0))).toHaveLength(1);
  for (const { page } of [office, laptop]) {
    await page.goto("/properties/");
    await expect(
      page.getByText("Camera 1").filter({ visible: true })
    ).toHaveCount(1);
    await expect(page.getByText("more than once")).toHaveCount(0);
  }
});

test("a cleaning that one computer listed goes away with the sync of the other", async ({
  browser,
  baseURL,
}) => {
  const office = await computer(browser, baseURL, OFFICE);
  const { cloud } = office;
  const laptop = await computer(browser, baseURL, LAPTOP, cloud);
  laptop.lists.tomorrow = [room(1), room(2)];
  await openDay(laptop.page, 1);
  await expect(camera(laptop.page)).toHaveCount(2);
  await expect.poll(() => jobsOf(cloud, day(1)).length).toBe(2);
  // The guests of room 2 cancel. Only the office syncs after that.
  office.lists.tomorrow = [room(1)];
  await openDay(office.page, 1);
  await expect.poll(() => jobsOf(cloud, day(1)).length).toBe(1);
  await expect(camera(office.page)).toHaveCount(1);
});

test("what one computer saves is not lost when the other one changes something else", async ({
  browser,
  baseURL,
}) => {
  const office = await computer(browser, baseURL, OFFICE);
  const { cloud } = office;
  const laptop = await computer(browser, baseURL, LAPTOP, cloud);
  await laptop.page.goto("/calendar/");
  await expect(
    laptop.page.getByRole("row", { name: "Casa Aurora, Added by you" })
  ).toBeVisible();

  await office.page.goto("/settings/#company");
  await office.page.getByRole("button", { name: "Add number" }).click();
  await office.page.getByLabel("WhatsApp number 1").fill("390000000101");
  await office.page
    .getByRole("button", { name: "Save company details" })
    .click();
  const numbers = () =>
    (cloud.appState?.payload.company_numbers as { list: Row[] } | undefined)
      ?.list;
  await expect.poll(numbers).toMatchObject([{ phone: "390000000101" }]);

  // The laptop still has the old settings, and what it does now is newer.
  await laptop.page
    .getByRole("button", { name: "Assign Carla Example to Duomo Studio" })
    .click();
  await expect
    .poll(
      () =>
        (cloud.appState?.payload.jobs as Row[]).find(
          (j) => j.place_name === "Duomo Studio" && j.date === day(1)
        )?.job_assignments
    )
    .toMatchObject([{ employee_id: "e_carla" }]);
  expect(numbers()).toMatchObject([{ phone: "390000000101" }]);
});

test("a computer without a Krossbooking login shows what the other one has done", async ({
  browser,
  baseURL,
}) => {
  const office = await computer(browser, baseURL, OFFICE);
  const { cloud } = office;
  const payload = cloud.appState?.payload as Row;
  payload.company_numbers = {
    list: [{ name: "Office", phone: "390000000101" }],
    updated_at: "2026-01-02T08:00:00.000Z",
  };
  office.lists.tomorrow = [
    room(1, {
      check_in: { date: day(1), time: "15:00" },
      guests: 4,
      same_day: true,
      next_known: true,
    }),
  ];
  await openDay(office.page, 1);
  await office.page
    .getByRole("button", { name: "Assign Anna Example to Camera 1" })
    .click();
  await office.page.goto("/properties/");
  await office.page.getByRole("button", { name: "Edit Camera 1" }).click();
  const form = office.page.getByRole("dialog");
  await form.getByLabel("Owner", { exact: true }).click();
  await office.page.getByRole("option", { name: "Owner Two" }).click();
  await form.getByLabel("Size").click();
  await office.page.getByRole("option", { name: "Camera" }).click();
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => rooms(cloud)[0]?.size).toBe("Camera");

  const { page } = await computer(browser, baseURL, null, cloud);
  await openDay(page, 1);
  await expect(page.getByRole("rowheader").nth(1)).toHaveText(
    /^City centre \(1\)demo-hotel1 same-dayAll have cleaners/
  );
  await expect(camera(page)).toContainText("Same-day");
  await page.goto("/properties/");
  await expect(page.getByRole("row", { name: /Camera 1/ })).toContainText(
    "Camera"
  );
  await page.goto("/");
  await page.getByRole("button", { name: "WhatsApp cleaners" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("1. Camera 1 (Owner Two), 4 guests")
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "One list for the company" })
    .click();
  await expect(dialog.getByLabel("The message")).toContainText(
    "Camera 1, 4 guests"
  );
  await expect(
    dialog.getByRole("button", { name: "Open chat with Office" })
  ).toBeVisible();
});

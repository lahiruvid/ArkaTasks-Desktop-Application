import { expect, test, type Page } from "@playwright/test";
import {
  addKrossbookingPlace,
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";
import {
  ACCOUNT,
  untilSynced,
  useFakeDesktop,
  type FakeDesktop,
} from "./support/fake-desktop";

type Row = Record<string, unknown>;

const room = (name: string): Row => ({
  id: "1",
  name,
  address: "Via Esempio 1",
  check_out: "10:00",
  check_in: null,
  guests: null,
  beds_type: "",
  beds: null,
  notes: "",
  room_id: name,
  guests_leaving: 2,
  same_day: false,
  is_listed: true,
  next_known: true,
});

/** What Krossbooking has now. The app syncs each time it opens. */
type Hotel = { today: Row[]; tomorrow: Row[]; warnings: string[] };

/** A computer that was connected and synced yesterday */
async function open(page: Page, path = "/") {
  const cloud = await useFakeCloud(page);
  const desktop = await useFakeDesktop(page);
  const hotel: Hotel = { today: [], tomorrow: [], warnings: [] };
  desktop.commands.kb_sync = () =>
    [hotel.today, hotel.tomorrow].map((rows, i) => ({
      day: day(i),
      rows,
      skipped: 0,
      not_found: [],
      warnings: i === 0 ? hotel.warnings : [],
    }));
  await page.addInitScript((id) => {
    const key = "arkatasks_krossbooking_accounts";
    if (localStorage.getItem(key)) return;
    const goodAt = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    localStorage.setItem(
      key,
      JSON.stringify({ [id]: { goodAt, triedOn: null, error: null, rows: {} } })
    );
  }, ACCOUNT.id);
  await untilSynced(desktop, () => page.goto(path));
  return { cloud, desktop, hotel };
}

const syncAgain = (page: Page, desktop: FakeDesktop) =>
  untilSynced(desktop, () => page.reload());

const removed = (page: Page) =>
  page
    .getByRole("alert", { name: /^Krossbooking removed/ })
    .filter({ visible: true });
const link = (page: Page, text: string) =>
  page.getByRole("link", { name: text }).filter({ visible: true });
const jobsOf = (cloud: FakeCloud, name: string) =>
  (cloud.appState?.payload.jobs as Row[]).filter((j) => j.place_name === name);

test("something is missing next to the cleanings: the side menu says what", async ({
  page,
}) => {
  const { desktop, hotel } = await open(page);
  await expect(link(page, "the CSV failed")).toHaveCount(0);

  hotel.today = [room("Suite Uno")];
  hotel.warnings = ["csv-failed", "arrivals-differ"];
  await syncAgain(page, desktop);
  await expect(link(page, "Account 1: the CSV failed")).toContainText(
    "All cleanings are here. Some details can be missing"
  );
  await expect(
    link(page, "Account 1: same-day marks can be missing")
  ).toBeVisible();
  // Nothing of it in the Schedule, and no pop-up: the cleanings are there.
  await page.goto(`/calendar/?date=${day(0)}`);
  await expect(
    page.getByRole("row", { name: "Suite Uno, From Krossbooking" })
  ).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("CSV");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await link(page, "Account 1: the CSV failed").click();
  const account = page
    .getByRole("region", { name: "Krossbooking" })
    .getByRole("listitem", { name: "Account 1" });
  await expect(account.getByRole("status")).toHaveText([
    /^The arrivals of \d+ \w+ are not the same as in Krossbooking/,
    /^The CSV of \d+ \w+ failed.*"Sync now" tries it again/,
  ]);

  hotel.warnings = [];
  await syncAgain(page, desktop);
  await expect(link(page, "the CSV failed")).toHaveCount(0);
  await expect(link(page, "same-day marks")).toHaveCount(0);
});

test("a cleaning that Krossbooking removed: out of the plan, and who was planned", async ({
  page,
  context,
}) => {
  const { cloud, desktop, hotel } = await open(page);
  const opened: string[] = [];
  await context.route("https://wa.me/**", (route) => {
    opened.push(decodeURIComponent(route.request().url()));
    return route.abort();
  });
  hotel.tomorrow = [room("Suite Uno"), room("Suite Due")];
  await syncAgain(page, desktop);
  await page.goto("/calendar/");
  const row = page.getByRole("row", { name: "Suite Uno, From Krossbooking" });
  for (const name of ["Anna Example", "Carla Example"]) {
    await page
      .getByRole("button", { name: `Assign ${name} to Suite Uno` })
      .click();
    await expect(
      page.getByRole("button", { name: `Unassign ${name} from Suite Uno` })
    ).toBeVisible();
  }
  await expect
    .poll(() => jobsOf(cloud, "Suite Uno")[0].job_assignments)
    .toHaveLength(2);

  // The guests of both rooms stay longer.
  hotel.tomorrow = [];
  await syncAgain(page, desktop);
  await expect(row).toHaveCount(0);
  const alert = removed(page);
  await expect(alert).toContainText("Krossbooking removed 2 cleanings");
  await expect(alert.getByRole("listitem")).toHaveText([
    /Suite Due · Tomorrow.*No cleaner was planned/,
    /Suite Uno · Tomorrow.*Anna and Carla were planned here. Tell them./,
  ]);
  await expect(page.getByRole("main")).not.toContainText("removed");
  await expectNoSidewaysScroll(page);
  // Carla has no phone number. And tomorrow nothing can be cleaned already.
  await expect(alert.getByRole("button")).toHaveText([
    "WhatsApp",
    "OK, I know",
  ]);
  await alert.getByRole("button", { name: /^WhatsApp Anna and Carla/ }).click();
  await expect.poll(() => opened.length).toBe(1);
  expect(opened[0]).toContain(
    "https://wa.me/390000000001?text=Hi Anna Example,"
  );
  expect(opened[0]).toContain("the cleaning of Suite Uno on");

  // It is in the menu of every page, until the owner has read it.
  await page.goto("/reports/");
  await alert.getByRole("button", { name: "OK, I know" }).click();
  await expect(alert).toHaveCount(0);
  await expect
    .poll(() => jobsOf(cloud, "Suite Uno")[0])
    .toMatchObject({
      status: "cancelled",
      krossbooking: { removal: { is_seen: true } },
    });
  await syncAgain(page, desktop);
  await expect(alert).toHaveCount(0);
});

test("a cleaning of today that was done already stays, with its pay", async ({
  page,
}) => {
  const { cloud, desktop, hotel } = await open(page);
  hotel.today = [room("Suite Uno"), room("Suite Due")];
  await syncAgain(page, desktop);
  await page.goto(`/calendar/?date=${day(0)}`);
  for (const place of ["Suite Uno", "Suite Due"]) {
    await page
      .getByRole("button", { name: `Assign Anna Example to ${place}` })
      .click();
    await expect
      .poll(() => jobsOf(cloud, place)[0]?.job_assignments)
      .toHaveLength(1);
  }
  // Anna has tapped "cleaned" for one of them.
  cloud.tables.clean_outbox = [
    { apartment_id: jobsOf(cloud, "Suite Due")[0].property_id, date: day(0) },
  ];
  hotel.today = [];
  await syncAgain(page, desktop);
  await expect(removed(page)).toContainText("Krossbooking removed 1 cleaning");
  await expect(removed(page)).toContainText("Suite Uno · Today");
  await removed(page).getByRole("button", { name: "Already cleaned" }).click();
  await expect(removed(page)).toHaveCount(0);
  await expect
    .poll(() => jobsOf(cloud, "Suite Uno")[0])
    .toMatchObject({
      status: "completed",
      job_assignments: [{ employee_id: "e_anna" }],
    });
  await syncAgain(page, desktop);
  for (const place of ["Suite Uno", "Suite Due"])
    await expect(
      page.getByRole("button", { name: `Unassign Anna Example from ${place}` })
    ).toBeVisible();
});

test("many alerts leave the menu free", async ({ page }) => {
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 0,
    height: 640,
  });
  const { cloud, desktop, hotel } = await open(page);
  for (let i = 1; i <= 12; i += 1)
    addKrossbookingPlace(cloud, `${i}`, `Suite ${i}`, {
      date: day(1),
      krossbooking: {
        check_in_date: null,
        check_in_time: null,
        check_out: "",
        guests: null,
        beds_type: "",
        notes: "",
        listed_on: [],
        removal: { day: day(1), cleaners: ["e_anna", "e_bruno"] },
        changed_at: "2026-01-02T08:00:00.000Z",
      },
    });
  hotel.warnings = ["csv-failed"];
  await syncAgain(page, desktop);
  await expect(removed(page)).toContainText("removed 12 cleanings");
  const last = link(page, "Account 1: the CSV failed");
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  if (page.viewportSize()?.width === 1280) {
    for (const name of ["Dashboard", "Settings"])
      await expect(link(page, name)).toBeInViewport();
    await expect(
      page.getByRole("button", { name: "Sign out" })
    ).toBeInViewport();
  } else await expect(page.getByRole("main")).toBeInViewport();
  await expectNoSidewaysScroll(page);
});

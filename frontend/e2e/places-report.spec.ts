import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import {
  addKrossbookingPlace,
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";
import { useFakeDesktop } from "./support/fake-desktop";
import { readPdf } from "./support/read-pdf.mjs";

const HOTELS = { "demo-one": "Rooms Centrale", "demo-two": "Hotel Aurora" };
type Guests = {
  hotel?: keyof typeof HOTELS;
  out?: string;
  arrive?: string | null;
  at?: string | null;
  guests?: number | null;
};

/** Places of two hotels that guests leave today. */
function addHotels(cloud: FakeCloud) {
  const payload = cloud.appState?.payload as Record<string, unknown>;
  payload.krossbooking_hotels = Object.fromEntries(
    Object.entries(HOTELS).map(([id, name]) => [
      id,
      { name, updated_at: "2026-01-02T08:00:00.000Z" },
    ])
  );
  const add = (
    id: string,
    name: string,
    { hotel = "demo-one", out = "10:00", arrive, at, guests }: Guests
  ) =>
    addKrossbookingPlace(cloud, id, name, {
      krossbooking: {
        hotel_id: hotel,
        listed_on: [day(0)],
        check_out: out,
        check_in_date: arrive ?? null,
        check_in_time: at ?? null,
        guests: guests ?? null,
        beds_type: "",
        notes: "",
        changed_at: "2026-01-02T08:00:00.000Z",
      },
    });
  add("1", "Suite Uno", { arrive: day(2), guests: 2 });
  add("2", "Suite Due", { arrive: day(0), at: "15:00", guests: 4 });
  add("3", "Suite Tre", { out: "", arrive: day(0), guests: 3 });
  add("4", "Camera Blu", { hotel: "demo-two", out: "08:30" });
}

const button = (page: Page) => page.getByRole("button", { name: "Places PDF" });

async function openToday(page: Page) {
  await page.goto("/calendar/");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByText("From Krossbooking (4)")).toBeVisible();
}

/** Hotels and places as the Schedule shows them, from top to bottom. */
const onScreen = (page: Page) =>
  page.locator("table tr").evaluateAll((rows) =>
    rows.flatMap((row) => {
      const hotel = row.querySelector("button[aria-expanded] .font-bold");
      const [, place] =
        /^(.*), From Krossbooking$/.exec(
          row.getAttribute("aria-label") ?? ""
        ) ?? [];
      const text = hotel?.textContent ?? place;
      return text ? [text] : [];
    })
  );

test("Places PDF: hotels and places of the day as in the Schedule, for the phone", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  addHotels(cloud);
  await openToday(page);
  await expectNoSidewaysScroll(page);
  const saved = page.waitForEvent("download");
  await button(page).click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/^Places \d+ \w+ \d{4}\.pdf$/);

  const [pdf, ...others] = readPdf(readFileSync(await file.path()));
  expect(others).toEqual([]);
  expect(pdf.width).toBe(100);
  const inTwoDays = new Date(`${day(2)}T12:00:00Z`).toLocaleDateString(
    "en-GB",
    { day: "numeric", month: "short" }
  );
  expect(pdf.texts.slice(1)).toEqual([
    "4 places  ·  2 hotels  ·  2 same-day",
    ...["Hotel Aurora (1)", "Out", "In", "Guests"],
    ...["1", "Camera Blu", "08:30", "–", "–"],
    ...["Rooms Centrale (3)", "Out", "In", "Guests"],
    ...["1", "Suite Due", "10:00", "15:00", "4"],
    ...["2", "Suite Tre", "–", "not given", "3"],
    ...["3", "Suite Uno", "10:00", inTwoDays, "2"],
  ]);
  const shown = await onScreen(page);
  expect(pdf.texts.filter((text) => shown.includes(text))).toEqual(shown);
});

test("a day without places from Krossbooking has no PDF", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  addHotels(cloud);
  await openToday(page);
  await expect(button(page)).toBeEnabled();
  await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
  await expect(button(page)).toBeDisabled();
});

test("in the desktop app Windows asks where to save, and the owner sees where it is", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  addHotels(cloud);
  const desktop = await useFakeDesktop(page);
  desktop.commands.save_files = () => {
    throw "The disk is full.";
  };
  await openToday(page);
  await button(page).click();
  const problem = page.getByRole("alert").filter({ hasText: "PDF" });
  await expect(problem).toContainText(
    "The PDF was not saved. The disk is full."
  );

  desktop.commands.save_files = () => ({
    file: "Places.pdf",
    folder: "Documents",
  });
  await problem.getByRole("button", { name: "Try again" }).click();
  const saved = page.getByRole("status").filter({ hasText: "PDF saved:" });
  await expect(saved).toContainText("Places.pdf, in Documents");
  await expect(problem).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await saved.getByRole("button", { name: "Open PDF" }).click();
  await expect
    .poll(() => desktop.calls.map((c) => c.command))
    .toContain("open_saved");

  // On another day this file is not the right one.
  await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
  await expect(saved).toHaveCount(0);
});

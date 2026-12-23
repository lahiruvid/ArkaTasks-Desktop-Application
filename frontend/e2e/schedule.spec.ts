import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_EMAIL,
  day,
  sampleData,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";

type SavedJob = {
  property_id: string;
  date: string;
  status: string;
  single_beds: number;
  job_assignments: { employee_id: string }[];
};

const row = (page: Page, place: string) =>
  page.getByRole("row").filter({ hasText: place });

function savedCleaners(cloud: FakeCloud, placeId: string, date: string) {
  const jobs = (cloud.appState?.payload.jobs ?? []) as SavedJob[];
  const job = jobs.find(
    (j) =>
      j.property_id === placeId && j.date === date && j.status !== "cancelled"
  );
  return (job?.job_assignments ?? []).map((a) => a.employee_id);
}

test("ticking and unticking a cleaner is saved to the cloud", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/calendar/");
  const place = row(page, "Belvedere Loft");
  await place.getByRole("button", { name: "Assign Anna Example" }).click();
  await expect(
    place.getByRole("button", { name: "Unassign Anna Example" })
  ).toBeVisible();
  await expect
    .poll(() => savedCleaners(cloud, "p_belvedere", day(1)))
    .toEqual(["e_anna"]);

  await place.getByRole("button", { name: "Unassign Anna Example" }).click();
  await expect
    .poll(() => savedCleaners(cloud, "p_belvedere", day(1)))
    .toEqual([]);
});

test("the count follows the ticks", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/calendar/");
  await expect(page.getByText("1 of 4 places have cleaners")).toBeVisible();
  await row(page, "Duomo Studio")
    .getByRole("button", { name: "Assign Bruno Example" })
    .click();
  await expect(page.getByText("2 of 4 places have cleaners")).toBeVisible();
});

test("days older than 3 days stay locked until the Google email is retyped", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/calendar/");
  await page.locator('input[type="date"]').first().fill(day(-10));
  const place = row(page, "Casa Aurora");
  await place.getByRole("button", { name: "Assign Anna Example" }).click();

  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("someone-else@example.com");
  await dialog.getByRole("button", { name: /unlock/i }).click();
  await expect(dialog.getByText("That is not the Google email")).toBeVisible();
  expect(savedCleaners(cloud, "p_aurora", day(-10))).toEqual(["e_bruno"]);

  await dialog.getByRole("textbox").fill(ADMIN_EMAIL);
  await dialog.getByRole("button", { name: /unlock/i }).click();
  await expect
    .poll(() => savedCleaners(cloud, "p_aurora", day(-10)).sort())
    .toEqual(["e_anna", "e_bruno"]);
});

test("an archived place is view only", async ({ page }) => {
  const data = sampleData();
  (data.properties as { id: string; archived: boolean }[])[0].archived = true;
  await useFakeCloud(page, { data });
  await page.goto("/calendar/");
  const place = row(page, "Casa Aurora");
  await expect(place.getByText("(removed)")).toBeVisible();
  await expect(
    place.getByRole("button", { name: "Details · Casa Aurora" })
  ).toBeDisabled();
  for (const box of await place.getByRole("spinbutton").all()) {
    await expect(box).toBeDisabled();
  }
});

test("save as default, then apply it to another day", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  page.on("dialog", (d) => void d.accept());
  await page.goto("/calendar/");
  await expect(
    row(page, "Casa Aurora").getByRole("button", {
      name: "Unassign Bruno Example",
    })
  ).toBeVisible();
  await page.getByRole("button", { name: "Save as default" }).click();
  await page.locator('input[type="date"]').first().fill(day(3));
  await page.getByRole("button", { name: "Apply default" }).click();
  await page.getByRole("button", { name: "Fill this day" }).click();
  await expect
    .poll(() => savedCleaners(cloud, "p_aurora", day(3)))
    .toEqual(["e_bruno"]);
});

test("a tick made while the first download still runs reaches the cloud", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  // This device has the data already; only the check with the cloud is slow.
  await page.goto("/calendar/");
  await expect(page.getByText("1 of 4 places have cleaners")).toBeVisible();
  await page.route(/app_state\?/, async (route) => {
    await new Promise((done) => setTimeout(done, 700));
    await route.fallback();
  });
  await page.reload();
  await page
    .getByRole("button", { name: "Assign Anna Example to Duomo Studio" })
    .click();
  await expect
    .poll(() =>
      (cloud.appState?.payload.jobs as { place_name: string }[]).some(
        (j) => j.place_name === "Duomo Studio"
      )
    )
    .toBe(true);
});

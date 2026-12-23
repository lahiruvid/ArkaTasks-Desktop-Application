import { expect, test, type Page } from "@playwright/test";
import {
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
} from "./support/fake-cloud";
import { LONG_PLACE, manyPlaces } from "./support/many-places";

/** 380 is the narrowest window of the desktop app. */
const WIDTHS = [380, 1280, 1366, 1920];

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(isMobile, "sets its own window sizes");
  await useFakeCloud(page, { data: manyPlaces() });
});

const rowHeights = (page: Page) =>
  page
    .locator("tbody tr[aria-label]")
    .evaluateAll((rows) => [
      ...new Set(rows.map((r) => Math.round(r.getBoundingClientRect().height))),
    ]);

test("the Schedule stays slim and readable with 80 places and 20 employees", async ({
  page,
}) => {
  await page.goto(`/calendar/?date=${day(0)}`);
  await expect(page.getByRole("row", { name: /, / })).toHaveCount(80);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSidewaysScroll(page);
    // As high as a row of version 1.0.1, also with a warning or a long name.
    if (width >= 1280) expect(await rowHeights(page)).toEqual([49]);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  const box = async (name: string) =>
    (await page.getByRole("columnheader", { name }).boundingBox())!;
  const top = (await box("Place")).y;
  await page
    .getByRole("row", { name: /Attico Arco 2, Added by you/ })
    .scrollIntoViewIfNeeded();
  await page
    .locator("table")
    .locator("..")
    .evaluate((e) => e.scrollBy(0, 900));
  // The headings stay in sight.
  expect((await box("Place")).y).toBeLessThanOrEqual(top);
  await expect(
    page.getByRole("columnheader", { name: "Place" })
  ).toBeInViewport();
});

test("nothing is cut in the guests and warning lines", async ({ page }) => {
  await page.goto(`/calendar/?date=${day(0)}`);
  await expect(page.getByText("6 guests: set beds")).toBeVisible();
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const cut = await page
      .locator("tbody p")
      .filter({ hasText: /guest/ })
      .evaluateAll((lines) =>
        lines
          .filter((e) => {
            const details = e
              .closest("td")
              ?.querySelector("button")
              ?.getBoundingClientRect();
            const isOver =
              !!details && e.getBoundingClientRect().right > details.left;
            return e.scrollWidth > e.clientWidth || isOver;
          })
          .map((e) => e.textContent)
      );
    expect(cut).toEqual([]);
  }
});

test("the dashboard shows the warnings without cutting or overlapping", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("3 places: beds not set")).toBeVisible();
  await expect(page.getByRole("listitem", { name: LONG_PLACE })).toContainText(
    "5 guests: set beds"
  );
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSidewaysScroll(page);
    const wide = await page
      .locator("li[id^=place-]")
      .evaluateAll((cards) =>
        cards.filter((c) => c.scrollWidth > c.clientWidth).map((c) => c.id)
      );
    expect(wide).toEqual([]);
  }
});

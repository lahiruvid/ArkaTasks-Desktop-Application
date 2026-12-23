import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addDeletePermanently,
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
} from "./support/fake-cloud";
import { LONG_PLACE, manyPlaces } from "./support/many-places";

/** 380 is the narrowest window of the desktop app. */
const WIDTHS = [380, 1280, 1366, 1920];

/** The windows of ordinary laptops and screens */
const DESKTOPS = WIDTHS.slice(1);

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(isMobile, "sets its own window sizes");
  await useFakeCloud(page, { data: manyPlaces() });
});

const rowNames = (page: Page, section: string) =>
  page
    .locator(`tbody tr[aria-label$="${section}"]`)
    .evaluateAll((rows) =>
      rows.map((r) => r.getAttribute("aria-label")?.split(", ")[0] ?? "")
    );

const rowHeights = (page: Page) =>
  page
    .locator("tbody tr[aria-label]")
    .evaluateAll((rows) => [
      ...new Set(rows.map((r) => Math.round(r.getBoundingClientRect().height))),
    ]);

test("the Schedule stays slim and readable with 80 places and 21 employees", async ({
  page,
}) => {
  await page.goto(`/calendar/?date=${day(0)}`);
  await expect(page.getByRole("row", { name: /, / })).toHaveCount(80);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoSidewaysScroll(page);
    // As high as a row of version 1.0.2, also with details or a warning.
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

test("the header is as low as before, and shows at least four letters of each name", async ({
  page,
}) => {
  await page.goto(`/calendar/?date=${day(0)}`);
  await expect(page.getByRole("row", { name: /, / })).toHaveCount(80);
  for (const width of DESKTOPS) {
    await page.setViewportSize({ width, height: 900 });
    const header = page.locator("thead");
    expect(Math.round((await header.boundingBox())!.height)).toBe(39);
    await expect
      .poll(() =>
        header.locator("th[title] span[aria-hidden]").evaluateAll((names) =>
          names
            .filter((name) => {
              const full = name.closest("th")?.title ?? "";
              const text = name.textContent ?? "";
              const letters = text.replace("...", "");
              const isPart = full
                .toLowerCase()
                .startsWith(letters.toLowerCase());
              const isShort = text.endsWith("...") && letters.length < 4;
              const box = name.parentElement as HTMLElement;
              return !isPart || isShort || box.scrollWidth > box.clientWidth;
            })
            .map((name) => name.textContent)
        )
      )
      .toEqual([]);
  }
  // 21 cleaners fit next to each other at 1366.
  await page.setViewportSize({ width: 1366, height: 900 });
  const box = page.locator("[data-scroll-box]");
  expect(await box.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await expect(
    page.getByRole("columnheader", { name: "Alessandra Colombo Ferrari" })
  ).toHaveAttribute("title", "Alessandra Colombo Ferrari");
});

test("same-day check-ins are on top, by arrival, in the Schedule and on the dashboard", async ({
  page,
}) => {
  await page.goto(`/calendar/?date=${day(0)}`);
  await expect(
    page.getByRole("rowheader", { name: "Same-day check-in (8)" })
  ).toBeVisible();
  const first = [
    "Casa Aurora",
    "Attico Limone",
    "Studio Giulia",
    LONG_PLACE,
    "Loft Luna",
    "Suite Bellini",
  ];
  expect((await rowNames(page, "From Krossbooking")).slice(0, 6)).toEqual(
    first
  );
  await page.getByLabel("Sort by").first().selectOption("My order");
  expect((await rowNames(page, "From Krossbooking")).slice(0, 6)).toEqual(
    first
  );
  await page.goto("/");
  await page.getByRole("button", { name: /^Today/ }).click();
  await expect(
    page
      .getByRole("region", { name: /^Assigned/ })
      .getByRole("heading", { level: 3 })
      .first()
  ).toHaveText("Casa Aurora");
  await expect(page.getByText("Same-day check-in")).toHaveCount(8);
});

test("nothing is cut in the times and warning lines", async ({ page }) => {
  await page.goto(`/calendar/?date=${day(0)}`);
  await expect(page.getByText("6 guests: set beds")).toBeVisible();
  await expect(page.getByText("6 guests, beds for 5")).toBeVisible();
  for (const width of DESKTOPS) {
    await page.setViewportSize({ width, height: 900 });
    const cut = await page
      .locator("tbody td p")
      .filter({ hasText: /^Out |guests: set|beds for/ })
      .evaluateAll((lines) =>
        lines
          .filter((e) => {
            const details = e
              .closest("td")
              ?.querySelector("button[title='Day details']")
              ?.getBoundingClientRect();
            const text = (e.firstElementChild ?? e).getBoundingClientRect();
            return (
              e.scrollWidth > e.clientWidth ||
              (!!details && text.right > details.left + 9)
            );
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
  await page.getByRole("button", { name: /^Today/ }).click();
  await expect(page.getByText("4 places: check the beds")).toBeVisible();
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

/** The highest card of version 1.0.2 with the same places. */
const HIGHEST_CARD: Record<number, number> = {
  1280: 292,
  1366: 251,
  1920: 251,
};

test("the cards show four cleaners and are not higher than before", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Today/ }).click();
  const card = (name: string) =>
    page.getByRole("listitem", { name, exact: true });
  await expect(card("Casa Aurora")).toContainText(
    /Alessandra, ?Francesca, ?Priyanka, ?Chiara ?\+1/
  );
  await expect(card("Villa Arco").first()).toContainText("+3");
  await expect(card("Loft Luna")).toContainText(
    /Davide, ?Giulia, ?Karim, ?Nadia$/
  );
  await expect(card("Casa Aurora").locator("p[title*=Matteo]")).toHaveAttribute(
    "title",
    "Alessandra Colombo Ferrari, Francesca De Santis, PRIYANKA SELVARATNAM, Chiara Jayawardena, Matteo Villa"
  );
  await expect(card("Attico Limone")).toContainText(
    "Alessandra Colombo Ferrari"
  );
  await page.addStyleTag({
    content: "li[id^=place-] { align-self: start }",
  });
  for (const width of DESKTOPS) {
    await page.setViewportSize({ width, height: 900 });
    // The buttons with the date field are next to each other.
    const top = async (e: Locator) => (await e.boundingBox())!.y;
    expect(
      Math.abs(
        (await top(page.getByRole("link", { name: "Edit schedule" }))) -
          (await top(page.getByLabel("Another date")))
      )
    ).toBeLessThanOrEqual(1);
    const cards = await page.locator("li[id^=place-]").evaluateAll((all) => ({
      highest: Math.max(...all.map((c) => c.getBoundingClientRect().height)),
      // Names that do not fit in their two lines
      cut: all
        .map((c) => c.querySelector<HTMLElement>("p[title]:last-child"))
        .filter((p) => p && p.scrollHeight > p.clientHeight + 1)
        .map((p) => p?.textContent),
    }));
    expect(cards.highest).toBeLessThanOrEqual(HIGHEST_CARD[width]);
    expect(cards.cut).toEqual([]);
  }
});

const isInWindow = async (page: Page, list: Locator) => {
  const box = (await list.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  return (
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= width &&
    box.y + box.height <= height
  );
};

test("every long list scrolls with the wheel and the keys, inside the window", async ({
  page,
}) => {
  test.slow();
  await useFakeCloud(page, { data: manyPlaces({ archived: true }) });
  for (const width of DESKTOPS) {
    await page.setViewportSize({ width, height: 700 });
    for (const [path, button, name, count] of [
      ["/properties/", "Archive place", "Place to archive", 80],
      ["/employees/", "Archive employee", "Employee to archive", 21],
    ] as const) {
      await page.goto(path);
      await page.getByRole("button", { name: button }).click();
      await page.getByRole("button", { name }).click();
      const list = page.getByRole("listbox", { name });
      const options = list.getByRole("option");
      await expect(options).toHaveCount(count);
      expect(await isInWindow(page, list)).toBe(true);
      await expect(options.last()).not.toBeInViewport();
      await list.hover();
      for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 400);
      await expect(options.last()).toBeInViewport({ ratio: 1 });
      for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -400);
      const search = page.getByRole("combobox", { name: `Search: ${name}` });
      for (let i = 0; i < count / 8; i++) await search.press("PageDown");
      await expect(options.last()).toBeInViewport({ ratio: 1 });
      const last = (await options.last().textContent()) ?? "";
      await search.press("Enter");
      await expect(list).toHaveCount(0);
      const chosen = await page.getByRole("button", { name }).textContent();
      expect(last.startsWith(chosen ?? "-")).toBe(true);
    }
  }

  // The cleaners on a dashboard card
  await page.goto("/");
  await page.getByRole("button", { name: /^Today/ }).click();
  await page
    .getByRole("button", { name: /^Assign a cleaner/ })
    .last()
    .click();
  const popup = page.getByRole("dialog", { name: /^Who cleans/ });
  await expect(popup).toBeVisible();
  await expect.poll(() => isInWindow(page, popup)).toBe(true);
  await popup.getByRole("list").hover();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 400);
  await expect(popup.getByRole("checkbox").last()).toBeInViewport({ ratio: 1 });
  await popup.getByRole("searchbox").fill("teo");
  await expect(popup.getByRole("checkbox")).toHaveText([/Matteo/, /Teo Silva/]);
});

test("the last of 84 archived places can be found and deleted for good", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page, {
    data: manyPlaces({ archived: true }),
  });
  addDeletePermanently(cloud);
  await page.goto("/properties/");
  const section = page.getByRole("region", { name: "Archived places" });
  const items = section.getByRole("listitem");
  await expect(items).toHaveCount(84);
  const list = section.getByRole("list");
  expect((await list.boundingBox())!.height).toBeLessThanOrEqual(401);
  await list.hover();
  for (let i = 0; i < 15; i++) await page.mouse.wheel(0, 400);
  const last = items.last();
  await expect(last).toBeInViewport({ ratio: 1 });
  const name = (await last.locator("span").first().innerText()).split(
    /\s{2,}|\n|(?=Owner|Example)/
  )[0];

  await last.getByRole("button", { name: /^Delete/ }).click();
  const popup = page.getByRole("dialog");
  await expect(popup).toContainText("You can't undo this.");
  await popup.getByRole("button", { name: "Cancel" }).click();
  await expect(items).toHaveCount(84);
  await last.getByRole("button", { name: /^Delete/ }).click();
  await expect(popup.getByRole("heading")).toContainText("permanently?");
  await popup.getByRole("button", { name: "Delete permanently" }).click();
  await expect(items).toHaveCount(83);
  await expect(section.getByRole("status")).toContainText("was deleted.");
  expect(name).not.toBe("");

  // Nothing is stuck after the pop-ups: the page still works.
  await section.getByRole("searchbox").fill("bellini");
  expect(await items.count()).toBeLessThan(12);
  await page.reload();
  await expect(items).toHaveCount(83);
});

/** Drags a row by its handle, to the lower half of another row. */
async function drag(page: Page, row: Locator, to: Locator, drop = true) {
  const handle = row.getByRole("button", { name: /^Move / });
  const from = (await handle.boundingBox())!;
  const target = (await to.boundingBox())!;
  await page.mouse.move(from.x + 8, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 30, { steps: 3 });
  await page.mouse.move(from.x + 8, target.y + target.height * 0.75, {
    steps: 8,
  });
  if (drop) await page.mouse.up();
}

test("dragging a row makes the owner's own order, which stays", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page, { data: manyPlaces() });
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`/calendar/?date=${day(0)}`);
  await expect(page.getByRole("row", { name: /, / })).toHaveCount(80);
  const box = page.locator("[data-scroll-box]");
  const section = "From Krossbooking";
  const row = (name: string, group = section) =>
    page.locator(`tbody tr[aria-label="${name}, ${group}"]`);
  const before = await rowNames(page, section);
  // The eight same-day ones have no handle.
  expect(before.slice(8, 12)).toEqual([
    "Studio Rialto",
    "Villa Arco",
    "Loft Navona",
    "Suite Duomo",
  ]);
  await expect(
    row(before[0]).getByRole("button", { name: /^Move / })
  ).toHaveCount(0);

  await box.evaluate((e) => (e.scrollTop = 300));
  await drag(page, row("Studio Rialto"), row("Loft Navona"), false);
  const line = page.locator("[data-landing-line]");
  await expect(line).toBeVisible();
  const lineBox = (await line.boundingBox())!;
  const below = (await row("Suite Duomo").boundingBox())!;
  expect(Math.abs(lineBox.y + 2 - below.y)).toBeLessThanOrEqual(2);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(line).toHaveCount(0);
  expect(await rowNames(page, section)).toEqual(before);

  await drag(page, row("Studio Rialto"), row("Loft Navona"));
  const moved = ["Villa Arco", "Loft Navona", "Studio Rialto", "Suite Duomo"];
  expect((await rowNames(page, section)).slice(8, 12)).toEqual(moved);
  await expect(page.getByLabel("Sort by").first()).toHaveValue("mine");
  await expect(page.getByLabel("Sort by").nth(1)).toHaveValue("name");

  // It cannot leave its section: dropped far below, it becomes the last one there.
  await box.evaluate((e) => (e.scrollTop = 500));
  const own = await rowNames(page, "Added by you");
  await drag(page, row("Casa Olivo"), row(own[2], "Added by you"));
  const krossbooking = await rowNames(page, section);
  expect(krossbooking.at(-1)).toBe("Casa Olivo");
  expect(krossbooking).toHaveLength(16);
  expect(await rowNames(page, "Added by you")).toEqual(own);

  // The other sort still works, and his order comes back.
  const sort = page.getByLabel("Sort by").first();
  await sort.selectOption("Next check-in");
  expect(await rowNames(page, section)).toEqual(before);
  await sort.selectOption("My order");
  expect(await rowNames(page, section)).toEqual(krossbooking);

  await expect
    .poll(() => cloud.appState?.payload.schedule_order)
    .toMatchObject({ krossbooking: { ids: expect.any(Array) } });
  await page.reload();
  await expect(sort).toHaveValue("mine");
  expect(await rowNames(page, section)).toEqual(krossbooking);
});

test("the table scrolls while a row is dragged to its edge", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`/calendar/?date=${day(0)}`);
  const box = page.locator("[data-scroll-box]");
  await expect(page.getByRole("row", { name: /, / })).toHaveCount(80);
  const own = await rowNames(page, "Added by you");
  const handle = page.getByRole("button", {
    name: `Move ${own[0]}`,
    exact: true,
  });
  await handle.scrollIntoViewIfNeeded();
  await box.evaluate((e) => e.scrollBy(0, 200));
  const start = await box.evaluate((e) => e.scrollTop);
  const grip = (await handle.boundingBox())!;
  const area = (await box.boundingBox())!;
  await page.mouse.move(grip.x + 8, grip.y + 8);
  await page.mouse.down();
  await page.mouse.move(grip.x + 8, area.y + area.height - 6, { steps: 8 });
  await expect
    .poll(() => box.evaluate((e) => e.scrollTop), { timeout: 15_000 })
    .toBeGreaterThan(start + 2000);
  await page.mouse.up();
  const after = await rowNames(page, "Added by you");
  expect(after.indexOf(own[0])).toBeGreaterThan(35);
  expect([...after].sort()).toEqual([...own].sort());
});

test("a row also moves with the arrow keys", async ({ page }) => {
  await page.goto(`/calendar/?date=${day(0)}`);
  await expect(page.getByRole("row", { name: /, / })).toHaveCount(80);
  const own = await rowNames(page, "Added by you");
  const handle = page.getByRole("button", {
    name: `Move ${own[0]}`,
    exact: true,
  });
  await handle.press("ArrowDown");
  await expect(handle).toBeFocused();
  await handle.press("ArrowDown");
  expect((await rowNames(page, "Added by you")).slice(0, 3)).toEqual([
    own[1],
    own[2],
    own[0],
  ]);
});

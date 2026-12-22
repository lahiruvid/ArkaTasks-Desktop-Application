import { expect, test, type Page } from "@playwright/test";
import {
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
} from "./support/fake-cloud";

const panel = (page: Page, title: "Today" | "Tomorrow") =>
  page.getByRole("region", { name: title, exact: true });

/** The big numbers of the glass bar: places, beds, assigned, cleaned. */
const figures = (page: Page, title: "Today" | "Tomorrow") =>
  panel(page, title).locator("dt + dd").allTextContents();

const card = (page: Page, title: "Today" | "Tomorrow", place: string) =>
  panel(page, title).getByRole("listitem", { name: place, exact: true });

test("each day shows its totals, and every place in the right group", async ({
  page,
}) => {
  await useFakeCloud(page);
  await page.goto("/");
  await expect.poll(() => figures(page, "Today")).toEqual(["4", "9", "3", "1"]);
  await expect
    .poll(() => figures(page, "Tomorrow"))
    .toEqual(["4", "3", "1", "0"]);
  const today = panel(page, "Today");
  await expect(today.getByText("3 single, 6 double")).toBeVisible();
  await expect(today.getByText("1 unassigned")).toBeVisible();
  await expect(today.getByRole("progressbar")).toHaveAttribute(
    "aria-valuetext",
    "1 of 3 done"
  );
  await expect(today.getByRole("heading", { level: 3 })).toHaveText([
    "To clean (2)",
    "No cleaner yet (1)",
    "Cleaned (1)",
  ]);
  await expect(today.getByRole("heading", { level: 4 })).toHaveText([
    "Casa Aurora",
    "Corte Verde Apartment with a long name",
    "Duomo Studio",
    "Belvedere Loft",
  ]);
  await expectNoSidewaysScroll(page);
});

test("a card shows beds, cleaners, note, status and where the place comes from", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  cloud.tables.kb_properties = [
    {
      source_key: "kb:demo-hotel:101",
      name: "Suite Uno",
      single_beds: 2,
      double_beds: 1,
      size_hint: null,
      removed: false,
    },
  ];
  await page.goto("/");
  const cleaned = card(page, "Today", "Belvedere Loft");
  await expect(cleaned.getByText("Cleaned", { exact: true })).toBeVisible();
  await expect(cleaned).toContainText("1 single");
  await expect(cleaned).toContainText("2 double");
  await expect(cleaned).toContainText("Added by you");
  await expect(
    cleaned.getByRole("list", { name: "Cleaners" }).getByRole("listitem")
  ).toHaveText(["BEBruno Example", "CECarla Example"]);

  const open = card(page, "Today", "Casa Aurora");
  await expect(open.getByText("Not started")).toBeVisible();
  await expect(open).toContainText("Note: Keys with reception");

  const pulled = card(page, "Tomorrow", "Suite Uno");
  await expect(pulled.getByText("Krossbooking")).toBeVisible();
  await expect(pulled.getByText("No cleaner", { exact: true })).toBeVisible();
});

test("assigning from a card opens that day, and the card then shows the cleaner", async ({
  page,
}) => {
  await useFakeCloud(page);
  await page.goto("/");
  await card(page, "Today", "Duomo Studio")
    .getByRole("link", { name: "Assign a cleaner to Duomo Studio" })
    .click();
  await expect(page.getByLabel("Another date")).toHaveValue(day(0));
  await page
    .getByRole("button", { name: "Assign Anna Example to Duomo Studio" })
    .click();
  await page.goBack();
  await expect(card(page, "Today", "Duomo Studio")).toContainText(
    "Anna Example"
  );
  await expect(card(page, "Tomorrow", "Duomo Studio")).toContainText(
    "Assign a cleaner"
  );
  await expect
    .poll(() => figures(page, "Today"))
    .toEqual(["4", "12", "4", "1"]);
});

test("today and tomorrow are side by side on a wide screen, stacked on a phone", async ({
  page,
}, info) => {
  await useFakeCloud(page);
  await page.goto("/");
  await expect(card(page, "Tomorrow", "Casa Aurora")).toBeVisible();
  const today = (await panel(page, "Today").boundingBox())!;
  const tomorrow = (await panel(page, "Tomorrow").boundingBox())!;
  if (info.project.name.startsWith("phone"))
    expect(tomorrow.y).toBeGreaterThanOrEqual(today.y + today.height);
  else expect(tomorrow.x).toBeGreaterThanOrEqual(today.x + today.width);
});

test("the places of a day can be hidden", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/");
  await expect(card(page, "Today", "Casa Aurora")).toBeVisible();
  await page.getByRole("button", { name: "Hide the places of today" }).click();
  await expect(panel(page, "Today").getByText("Casa Aurora")).toBeHidden();
  await expect(card(page, "Tomorrow", "Casa Aurora")).toBeVisible();
});

test("a cleaner's tap counts as cleaned", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  cloud.tables.clean_outbox = [{ apartment_id: "p_aurora", date: day(0) }];
  await page.goto("/");
  await expect.poll(() => figures(page, "Today")).toEqual(["4", "9", "3", "2"]);
  await expect(
    card(page, "Today", "Casa Aurora").getByText("Cleaned", { exact: true })
  ).toBeVisible();
});

test("the dashboard still works when the taps cannot be read", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  cloud.missingTables.add("clean_outbox");
  await page.goto("/");
  await expect.poll(() => figures(page, "Today")).toEqual(["4", "9", "3", "1"]);
});

test("WhatsApp notify keeps one message per cleaner, places by name", async ({
  page,
  context,
}) => {
  await useFakeCloud(page);
  const opened: URL[] = [];
  await context.route("https://wa.me/**", (route) => {
    opened.push(new URL(route.request().url()));
    return route.fulfill({ status: 200, body: "WhatsApp" });
  });
  await page.goto("/");
  await panel(page, "Today")
    .getByRole("button", { name: "WhatsApp notify cleaners" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Send all (2)" }).click();
  await expect(
    dialog.getByText("Opened 2. Skipped 1 (no phone).")
  ).toBeVisible();
  expect(opened.map((u) => u.pathname)).toEqual([
    "/390000000001",
    "/390000000002",
  ]);
  const anna = opened[0].searchParams.get("text") ?? "";
  expect(anna.indexOf("1. Casa Aurora")).toBeGreaterThan(0);
  expect(anna.indexOf("2. Corte Verde")).toBeGreaterThan(
    anna.indexOf("1. Casa Aurora")
  );
});

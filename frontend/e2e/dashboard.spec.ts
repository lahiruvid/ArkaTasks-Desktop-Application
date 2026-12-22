import { expect, test, type Page } from "@playwright/test";
import {
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
} from "./support/fake-cloud";

const panel = (page: Page, title: "Today" | "Tomorrow") =>
  page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });

const stats = (page: Page, title: "Today" | "Tomorrow") =>
  panel(page, title).locator("dd").allTextContents();

test("stat tiles match the job list, open jobs first", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/");
  await expect.poll(() => stats(page, "Today")).toEqual(["1", "2", "3"]);
  await expect.poll(() => stats(page, "Tomorrow")).toEqual(["0", "1", "1"]);
  const rows = panel(page, "Today").locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Casa Aurora");
  await expect(rows.nth(1)).toContainText("Corte Verde");
  await expect(rows.nth(2)).toContainText("Belvedere Loft");
  await expect(rows.nth(2)).toContainText("Cleaned");
  await expectNoSidewaysScroll(page);
});

test("a cleaner's tap counts as done", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  cloud.tables.clean_outbox = [{ apartment_id: "p_aurora", date: day(0) }];
  await page.goto("/");
  await expect.poll(() => stats(page, "Today")).toEqual(["2", "1", "3"]);
});

test("the dashboard still works when the taps cannot be read", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  cloud.missingTables.add("clean_outbox");
  await page.goto("/");
  await expect.poll(() => stats(page, "Today")).toEqual(["1", "2", "3"]);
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

import { expect, test } from "@playwright/test";
import { useFakeCloud } from "./support/fake-cloud";

test.beforeEach(async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/reports/");
});

test("the month detail adds up and the PDF downloads", async ({ page }) => {
  await page.getByRole("button", { name: "Monthly" }).click();
  const rows = page.locator("tbody tr");
  await expect(rows.first()).toContainText("60,00");
  const count = await rows.count();
  await expect(page.locator("tfoot")).toContainText(`Totale (${count})`);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
});

test("owner filter, report types and periods still work", async ({ page }) => {
  await page.getByRole("button", { name: "Monthly" }).click();
  await page.getByLabel("Owner").click();
  await page.getByRole("option", { name: "Owner Two" }).click();
  await expect(page.locator("tbody tr").first()).toContainText("Corte Verde");
  await expect(page.locator("tbody")).not.toContainText("Casa Aurora");

  await page.getByRole("button", { name: "Employee pay" }).click();
  await expect(page.getByLabel("Report day")).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await expect(page.locator("tfoot")).toContainText("90,00");
  await page.getByRole("button", { name: "Next day" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);

  await page.getByRole("button", { name: "Calendar" }).click();
  await expect(
    page.getByRole("columnheader", { name: "House Name" })
  ).toBeVisible();
});

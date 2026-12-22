import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_EMAIL,
  expectNoSidewaysScroll,
  sampleData,
  SUPABASE_URL,
  useFakeCloud,
} from "./support/fake-cloud";

const section = (page: Page, name: string) =>
  page.getByRole("region", { name });

test("the index jumps to each section", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/settings/");
  const index = page.getByRole("navigation", { name: "Settings sections" });
  for (const name of [
    "Company",
    "Krossbooking",
    "App connection",
    "Cloud sync",
    "Backups and recovery",
  ]) {
    await index.getByRole("link", { name }).click();
    await expect(section(page, name)).toBeInViewport();
  }
  await expectNoSidewaysScroll(page);
});

test("company details: field errors, then Saved, then in the cloud", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/settings/");
  const company = section(page, "Company");
  await company.getByLabel("Company name").fill("");
  await expect(company.getByRole("alert")).toHaveText(
    "Enter the company name."
  );
  await company.getByLabel("Company name").fill("New Example Name");
  await company.getByLabel("Your WhatsApp number").fill("12");
  await expect(company.getByRole("alert")).toContainText("country code");
  await expect(
    company.getByRole("button", { name: "Save company details" })
  ).toBeDisabled();
  await company.getByLabel("Your WhatsApp number").fill("390000000077");
  await company.getByRole("button", { name: "Save company details" }).click();
  await expect(company.getByRole("status")).toHaveText("Saved.");
  await expect
    .poll(() => cloud.appState?.payload.settings)
    .toMatchObject({
      company_name: "New Example Name",
      whatsapp: "390000000077",
    });
});

test("a sync does not overwrite a field while the owner is typing", async ({
  page,
}) => {
  await useFakeCloud(page);
  await page.goto("/settings/");
  const name = section(page, "Company").getByLabel("Company name");
  await expect(name).toHaveValue("Example Cleaning");
  await name.fill("Half typed");
  await page.evaluate(() => window.dispatchEvent(new Event("dclean-sync")));
  await expect(name).toHaveValue("Half typed");
});

test("save and connect asks first, then loads the cloud", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/settings/");
  const connection = section(page, "App connection");
  await expect(connection.getByLabel("Supabase project URL")).toHaveValue(
    SUPABASE_URL
  );
  await connection.getByLabel("Supabase project URL").fill("http://insecure");
  await expect(connection.getByRole("alert")).toContainText("https://");
  await connection.getByLabel("Supabase project URL").fill(SUPABASE_URL);
  await connection.getByRole("button", { name: "Save and connect" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("4 places");
  await dialog
    .getByRole("button", { name: "Clear device and load cloud" })
    .click();
  await expect(connection.getByRole("status")).toContainText("Connected.");
});

test("sync now and disconnect", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/settings/");
  const sync = section(page, "Cloud sync");
  await sync.getByRole("button", { name: "Sync now" }).click();
  await expect(
    sync.getByText(/Synced \(merge|Already up to date/)
  ).toBeVisible();

  await sync.getByRole("button", { name: "Disconnect" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(
    await page.evaluate(() => localStorage.getItem("dclean_cloud_config"))
  ).not.toBeNull();
  await sync.getByRole("button", { name: "Disconnect" }).click();
  await dialog.getByRole("button", { name: "Disconnect" }).click();
  await expect(
    sync.getByText("Cloud disconnected on this device")
  ).toBeVisible();
  await expect(
    section(page, "App connection").getByLabel("Supabase project URL")
  ).toHaveValue("");
});

test("restoring a full backup says what will happen, then restores", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  const backup = sampleData();
  (backup.settings as { company_name: string }).company_name = "From backup";
  cloud.tables.app_full_backups = [
    {
      id: 7,
      summary: "4 places",
      reason: "daily",
      created_at: "2026-12-01T08:00:00Z",
      payload: backup,
    },
  ];
  await page.goto("/settings/");
  const backups = section(page, "Backups and recovery");
  await backups.getByRole("button", { name: "Restore", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("live cloud for every device");
  await dialog.getByRole("button", { name: "Restore backup" }).click();
  await expect(section(page, "Company").getByLabel("Company name")).toHaveValue(
    "From backup"
  );
});

test("email backup says it is off when no address is set", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/settings/");
  await expect(
    page.getByText("Email backup is off for this build.")
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Send backup email now" })
  ).toHaveCount(0);
});

test("advanced restore needs the signed-in Google email", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/settings/");
  const backups = section(page, "Backups and recovery");
  const email = backups.getByLabel("Retype your Google email to unlock");
  await email.fill("someone-else@example.com");
  await backups
    .getByRole("button", { name: "Unlock advanced restore" })
    .click();
  await expect(backups.getByRole("alert")).toContainText(
    "not the Google email"
  );
  await email.fill(ADMIN_EMAIL);
  await backups
    .getByRole("button", { name: "Unlock advanced restore" })
    .click();
  await expect(
    backups.getByRole("heading", { name: "On this device" })
  ).toBeVisible();
});

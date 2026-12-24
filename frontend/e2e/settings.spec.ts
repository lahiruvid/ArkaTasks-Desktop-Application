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

const menu = (page: Page) =>
  page.getByRole("navigation", { name: "Settings sections" });
const openSection = (page: Page, name: string) =>
  menu(page).getByRole("button", { name }).click();

const SECTIONS = [
  "Company",
  "Krossbooking",
  "Phone link for employees",
  "App connection",
  "Cloud sync",
  "Backups and recovery",
];

test("the menu shows one section at a time and marks it", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/settings/");
  for (const name of SECTIONS) {
    await openSection(page, name);
    await expect(section(page, name)).toBeVisible();
    await expect(
      page.getByRole("main").getByRole("heading", { level: 2 })
    ).toHaveText([name]);
    await expect(menu(page).locator("[aria-current=true]")).toHaveText([name]);
    await expectNoSidewaysScroll(page);
  }
  // The last one is open again the next time.
  await page.goto("/");
  await page.goto("/settings/");
  await expect(section(page, "Backups and recovery")).toBeVisible();
});

test("switching sections keeps what was typed", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/settings/");
  const name = section(page, "Company").getByLabel("Company name");
  await expect(name).toHaveValue("Example Cleaning");
  await name.fill("Half typed");
  await openSection(page, "Cloud sync");
  await openSection(page, "Company");
  await expect(section(page, "Company").getByLabel("Company name")).toHaveValue(
    "Half typed"
  );
});

test("phone link: saved, copied and shared on WhatsApp", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const cloud = await useFakeCloud(page);
  await page.addInitScript(() => {
    window.open = (url) => {
      document.title = String(url);
      return null;
    };
  });
  await page.goto("/settings/#phone-link");
  const phone = section(page, "Phone link for employees");
  await expect(phone.getByText("There is no phone link yet")).toBeVisible();
  await expect(phone.getByRole("button")).toHaveCount(1);
  await phone.getByLabel("Web app address").fill("http://insecure.example.com");
  await phone.getByRole("button", { name: "Save address" }).click();
  await expect(phone.getByRole("alert")).toContainText("https://");

  await phone.getByLabel("Web app address").fill("cleaners.example.com");
  await phone.getByRole("button", { name: "Save address" }).click();
  await expect
    .poll(() => cloud.appState?.payload.settings)
    .toMatchObject({ phone_link: "https://cleaners.example.com" });
  await phone.getByRole("button", { name: "Copy link" }).click();
  await expect(phone.getByText("Copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "https://cleaners.example.com"
  );
  await phone.getByRole("button", { name: "Share on WhatsApp" }).click();
  const shared = new URL(await page.title());
  expect(shared.origin + shared.pathname).toBe("https://wa.me/");
  expect(shared.searchParams.get("text")).toContain(
    "https://cleaners.example.com"
  );
  await expectNoSidewaysScroll(page);
});

test("company details: field errors, then Saved, then in the cloud", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/settings/");
  const company = section(page, "Company");
  await expect(company.getByLabel("Company name")).toHaveValue(
    "Example Cleaning"
  );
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

test("more numbers of the company: added, checked, saved, and removed", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/settings/");
  const company = section(page, "Company");
  const save = company.getByRole("button", { name: "Save company details" });
  const add = company.getByRole("button", { name: "Add number" });
  await add.click();
  await expect(company.getByLabel("Name 1")).toBeFocused();
  await company.getByLabel("Name 1").fill("Office");
  // Not yet: he is still typing.
  await expect(company.getByRole("alert")).toHaveCount(0);
  await save.click();
  await expect(company.getByRole("alert")).toContainText(
    "Enter the number too"
  );
  await company.getByLabel("WhatsApp number 1").fill("123");
  await expect(company.getByRole("alert")).toContainText("country code");
  await expect(save).toBeDisabled();
  await company.getByLabel("WhatsApp number 1").fill("+39 000 000 0101");
  await expect(company.getByRole("alert")).toHaveCount(0);
  await add.click();
  await company.getByLabel("WhatsApp number 2").fill("390000000102");
  await add.click(); // An empty row is not saved.
  await save.click();
  await expect(company.getByRole("status")).toHaveText("Saved.");
  await expect(company.getByLabel(/^WhatsApp number \d/)).toHaveCount(2);
  const office = { name: "Office", phone: "+39 000 000 0101" };
  await expect
    .poll(() => cloud.appState?.payload.company_numbers)
    .toMatchObject({ list: [office, { name: "", phone: "390000000102" }] });
  await expectNoSidewaysScroll(page);

  await page.reload();
  await expect(company.getByLabel("Name 1")).toHaveValue("Office");
  await company.getByRole("button", { name: "Remove number 2" }).click();
  await save.click();
  await expect
    .poll(() => cloud.appState?.payload.company_numbers)
    .toMatchObject({ list: [office] });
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
  await page.goto("/settings/#connection");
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
  await page.goto("/settings/#sync");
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
  await openSection(page, "App connection");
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
  await page.goto("/settings/#backups");
  const backups = section(page, "Backups and recovery");
  await backups.getByRole("button", { name: "Restore", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("live cloud for every device");
  await dialog.getByRole("button", { name: "Restore backup" }).click();
  await openSection(page, "Company");
  await expect(section(page, "Company").getByLabel("Company name")).toHaveValue(
    "From backup"
  );
});

test("backups: no email backup, and a file still imports", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/settings/#backups");
  const backups = section(page, "Backups and recovery");
  await expect(backups.getByText(/email backup/i)).toHaveCount(0);
  for (const name of ["Full cloud backups", "Backup file"])
    await expect(backups.getByRole("heading", { name })).toBeVisible();

  const backup = sampleData();
  (backup.settings as { company_name: string }).company_name = "From file";
  await backups.getByLabel("Backup file to import").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Import file" })
    .click();
  await expect(backups.getByText(/^Imported 4 places/)).toBeVisible();
  await openSection(page, "Company");
  await expect(section(page, "Company").getByLabel("Company name")).toHaveValue(
    "From file"
  );
});

test("advanced restore needs the signed-in Google email", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/settings/#backups");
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

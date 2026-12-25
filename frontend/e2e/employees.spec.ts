import { expect, test } from "@playwright/test";
import {
  ADMIN_EMAIL,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";

type SavedEmployee = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  archived: boolean;
};

const saved = (cloud: FakeCloud, name: string) =>
  ((cloud.appState?.payload.employees ?? []) as SavedEmployee[]).find(
    (e) => e.name === name
  );

test("add an employee: saved, and the Gmail goes on the access list", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/employees/");
  await page.getByRole("button", { name: "Add employee" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Dario Example");
  await dialog.getByLabel("Phone").fill("390000000004");
  await dialog.getByLabel("Gmail (sign-in)").fill("not-an-email");
  await expect(
    dialog.getByRole("button", { name: "Add employee" })
  ).toBeDisabled();
  await dialog.getByLabel("Gmail (sign-in)").fill("Dario@Example.com");
  await dialog.getByRole("button", { name: "Add employee" }).click();

  await expect(
    page.getByRole("heading", { name: "Dario Example" })
  ).toBeVisible();
  await expect
    .poll(() => saved(cloud, "Dario Example"))
    .toMatchObject({ phone: "390000000004", email: "dario@example.com" });
  const access = cloud.requests.find(
    (r) => r.method === "POST" && r.path.startsWith("/rest/v1/access_allowlist")
  );
  expect(access?.body).toMatchObject({
    email: "dario@example.com",
    role: "employee",
  });
});

test("edit and archive keep the employee's record", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/employees/");
  await page.getByRole("button", { name: "Edit Carla Example" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Phone").fill("390000000003");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect
    .poll(() => saved(cloud, "Carla Example")?.phone)
    .toBe("390000000003");

  await page.getByRole("button", { name: "Archive employee" }).click();
  await dialog.getByRole("button", { name: "Employee to archive" }).click();
  await page.getByRole("option", { name: "Carla Example" }).click();
  await dialog.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.getByText("Archived employees (1)")).toBeVisible();
  await expect.poll(() => saved(cloud, "Carla Example")?.archived).toBe(true);
});

/** A second person who runs the company */
const OTHER_ADMIN = {
  email: "partner@example.com",
  role: "admin",
  employee_id: null,
};
const accessOf = (cloud: FakeCloud, email: string) =>
  cloud.tables.access_allowlist.find((row) => row.email === email);

test("the Gmail of an admin is refused, and stays an admin", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  cloud.tables.access_allowlist = [{ ...OTHER_ADMIN }];
  await page.goto("/employees/");
  await page.getByRole("button", { name: "Add employee" }).click();
  const dialog = page.getByRole("dialog");
  const gmail = dialog.getByLabel("Gmail (sign-in)");
  const add = dialog.getByRole("button", { name: "Add employee" });
  await dialog.getByLabel("Full name").fill("Dario Example");
  await gmail.fill(ADMIN_EMAIL.toUpperCase());
  await add.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "This is your own Gmail. An employee needs a different one."
  );
  await expect(gmail).toHaveAttribute("aria-invalid", "true");

  await gmail.fill(OTHER_ADMIN.email);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await add.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "An admin signs in with this Gmail. An employee needs a different one."
  );
  expect(saved(cloud, "Dario Example")).toBeUndefined();
  expect(cloud.tables.access_allowlist).toEqual([OTHER_ADMIN]);

  await gmail.fill("dario@example.com");
  await add.click();
  await expect(
    page.getByText("dario@example.com can now sign in with Google.")
  ).toBeVisible();
  expect(accessOf(cloud, "dario@example.com")).toMatchObject({
    role: "employee",
  });
});

test("changing to the Gmail of an admin is refused, and the old one still works", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  const anna = { email: "anna@example.com", role: "employee" };
  cloud.tables.access_allowlist = [
    { ...OTHER_ADMIN },
    { ...anna, employee_id: "e_anna" },
  ];
  await page.goto("/employees/");
  await page.getByRole("button", { name: "Edit Anna Example" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Gmail (sign-in)").fill(OTHER_ADMIN.email);
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByRole("alert")).toContainText("An admin signs in");
  expect(accessOf(cloud, OTHER_ADMIN.email)).toEqual(OTHER_ADMIN);
  expect(accessOf(cloud, anna.email)).toMatchObject(anna);

  // An ordinary change keeps the one row of this Gmail.
  await dialog.getByLabel("Gmail (sign-in)").fill(anna.email);
  await dialog.getByLabel("Full name").fill("Anna Second Example");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect
    .poll(() => accessOf(cloud, anna.email)?.display_name)
    .toBe("Anna Second Example");
  expect(cloud.tables.access_allowlist).toHaveLength(2);
});

test("restoring an employee who has the Gmail of an admin leaves the admin alone", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  cloud.tables.access_allowlist = [{ ...OTHER_ADMIN }];
  const employees = cloud.appState?.payload.employees as SavedEmployee[];
  Object.assign(employees[0], { email: OTHER_ADMIN.email, archived: true });
  await page.goto("/employees/");
  await page.getByText("Archived employees (1)").click();
  await page.getByRole("button", { name: /^Restore/ }).click();
  await expect(
    page.getByText(/An admin signs in with this Gmail/)
  ).toBeVisible();
  expect(cloud.tables.access_allowlist).toEqual([OTHER_ADMIN]);
});

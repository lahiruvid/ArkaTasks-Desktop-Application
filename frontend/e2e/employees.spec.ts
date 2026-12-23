import { expect, test } from "@playwright/test";
import { useFakeCloud, type FakeCloud } from "./support/fake-cloud";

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

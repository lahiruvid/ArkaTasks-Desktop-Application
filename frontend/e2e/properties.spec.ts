import { expect, test } from "@playwright/test";
import { useFakeCloud, type FakeCloud } from "./support/fake-cloud";

const saved = (cloud: FakeCloud, name: string) =>
  (
    (cloud.appState?.payload.properties ?? []) as Record<string, unknown>[]
  ).find((p) => p.name === name);

test("add a property with every field", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/properties/");
  await page.getByRole("button", { name: "Add property" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Owner", { exact: true }).click();
  await page.getByRole("option", { name: "Owner Two" }).click();
  await dialog.getByLabel("Place name").fill("Elm House");
  await expect(
    dialog.getByRole("button", { name: "Add property" })
  ).toBeDisabled();
  await dialog.getByLabel("Size").click();
  await expect(page.getByRole("option")).toHaveText([
    ...["Camera", "Monolocale", "Bilocale", "Trilocale"],
    ...["Quadrilocale", "Quadrilocale +"],
  ]);
  await page.getByRole("option", { name: "Camera" }).click();
  await dialog.getByLabel("Single beds").fill("2");
  await dialog.getByLabel("Double beds").fill("1");
  await dialog.getByLabel("Extra pillows").fill("1");
  await dialog.getByLabel("Owner pay").fill("80.50");
  await dialog.getByLabel("Employee pay").fill("40");
  await dialog.getByLabel("Price per single bed").fill("3");
  await dialog.getByLabel("Price per double bed").fill("5");
  await dialog.getByLabel("Price per extra pillow").fill("1.5");
  await dialog.getByRole("button", { name: "Add property" }).click();
  await expect
    .poll(() => saved(cloud, "Elm House"))
    .toMatchObject({
      owner: "Owner Two",
      size: "Camera",
      single_beds: 2,
      double_beds: 1,
      pillow_covers_single: 1,
      pillow_covers_double: 2,
      extra_pillows: 1,
      owner_amount: 80.5,
      employee_pay_amount: 40,
      bedsheet_cost: 12.5,
      archived: false,
    });
});

test("edit keeps the other values, archive and restore are soft", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/properties/");
  await page
    .getByRole("button", { name: "Edit Casa Aurora" })
    .filter({ visible: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Owner pay").fill("75");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect
    .poll(() => saved(cloud, "Casa Aurora"))
    .toMatchObject({
      id: "p_aurora",
      owner_amount: 75,
      employee_pay_amount: 30,
      double_beds: 2,
    });

  await page.getByRole("button", { name: "Archive place" }).click();
  await dialog.getByRole("button", { name: "Place to archive" }).click();
  await page.getByRole("option", { name: /Casa Aurora/ }).click();
  await dialog.getByRole("button", { name: "Archive", exact: true }).click();
  await expect.poll(() => saved(cloud, "Casa Aurora")?.archived).toBe(true);
  await page.getByRole("button", { name: "Restore Casa Aurora" }).click();
  await expect.poll(() => saved(cloud, "Casa Aurora")?.archived).toBe(false);
});

test("owners can be added with a WhatsApp number", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/properties/");
  await page.getByRole("button", { name: "Owners" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("New owner name").fill("Owner Three");
  await dialog.getByLabel("New owner WhatsApp number").fill("390000000013");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect
    .poll(() => cloud.appState?.payload.owners)
    .toContainEqual(
      expect.objectContaining({ name: "Owner Three", whatsapp: "390000000013" })
    );
});

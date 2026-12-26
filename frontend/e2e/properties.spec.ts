import { expect, test } from "@playwright/test";
import { useFakeCloud, type FakeCloud } from "./support/fake-cloud";
import { manyPlaces } from "./support/many-places";

type Row = Record<string, unknown>;

const saved = (cloud: FakeCloud, name: string) =>
  ((cloud.appState?.payload.properties ?? []) as Row[]).find(
    (p) => p.name === name
  );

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

test("the window shows the calculation while the owner types", async ({
  page,
}) => {
  await useFakeCloud(page);
  await page.goto("/properties/");
  await page.getByRole("button", { name: "Add property" }).click();
  const dialog = page.getByRole("dialog");
  const boxes = {
    "Single beds": "1",
    "Price per single bed": "5",
    "Double beds": "2",
    "Price per double bed": "8",
    "Extra pillows": "1",
    // The app writes a comma. The box is in English, and takes both signs.
    "Price per extra pillow": "1,50",
    "Extra cost": "3.00",
    "Extra sheet cost": "0,25",
  };
  for (const [label, value] of Object.entries(boxes)) {
    const box = dialog.getByLabel(label, { exact: true });
    await box.clear();
    await box.pressSequentially(value);
  }
  for (const how of ["1 × 5,00 € =", "2 × 8,00 € =", "1 × 1,50 € ="])
    await expect(dialog.getByText(how).filter({ visible: true })).toHaveCount(
      1
    );
  const total = dialog.getByText("Totale biancheria + extra");
  await expect(total).toContainText("25,75 €");
  // Whoever scrolls with the mouse over a box does not change its price.
  await dialog.getByLabel("Extra cost").click();
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(200);
  await expect(total).toContainText("25,75 €");
});

test("every box of the window is in sight on a laptop", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "sets its own window sizes");
  await useFakeCloud(page);
  await page.goto("/properties/");
  await page.getByRole("button", { name: "Add property" }).click();
  const boxes = page.getByRole("dialog").getByRole("spinbutton");
  await expect(boxes).toHaveCount(12);
  // The app as it opens, and the whole screen of a small laptop
  for (const size of [
    { width: 1280, height: 820 },
    { width: 1366, height: 688 },
  ]) {
    await page.setViewportSize(size);
    for (const box of await boxes.all())
      await expect(box).toBeInViewport({ ratio: 1 });
  }
});

test("places are in a group for each hotel, and can be searched", async ({
  page,
}) => {
  const data = manyPlaces();
  const places = data.properties as Row[];
  await useFakeCloud(page, { data });
  await page.goto("/properties/");
  const button = (name: RegExp) =>
    page.getByRole("button", { name }).filter({ visible: true });
  const edit = button(/^Edit /);
  await expect(edit).toHaveCount(places.length);
  const own = button(/^Added by you/);
  await own.click();
  await expect(own).toHaveAttribute("aria-expanded", "false");
  const inHotels = places.filter((p) => p.external_source).length;
  await expect(edit).toHaveCount(inHotels);
  await own.click();
  await button(/^Krossbooking/).click();
  await expect(edit).toHaveCount(inHotels);
  await button(/^All/).click();

  // A closed group does not hide what is searched.
  await own.click();
  const name = String(places.find((p) => !p.external_source)?.name);
  const search = page.getByRole("searchbox", { name: "Search place" });
  await search.fill(name);
  await expect(edit.first()).toHaveAccessibleName(`Edit ${name}`);
  await search.fill("nothing like this");
  await expect(page.getByText("No place found.")).toBeVisible();
});

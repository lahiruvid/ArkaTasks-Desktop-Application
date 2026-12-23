import { expect, test, type Page } from "@playwright/test";
import {
  addDeletePermanently,
  sampleData,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";

type Row = Record<string, unknown>;

/** Casa Aurora and Bruno have past jobs, Duomo Studio has none. */
function withArchived(): Row {
  const data = sampleData();
  const archive = (rows: Row[], ids: string[]) =>
    rows.map((r) =>
      ids.includes(String(r.id)) ? { ...r, archived: true } : r
    );
  return {
    ...data,
    properties: archive(data.properties as Row[], ["p_aurora", "p_duomo"]),
    employees: [
      ...archive(data.employees as Row[], ["e_bruno"]),
      {
        id: "e_mistake",
        name: "Mistake Example",
        phone: null,
        email: null,
        color_code: "#0d9488",
        archived: true,
      },
    ],
  };
}

const names = (cloud: FakeCloud, list: "properties" | "employees") =>
  (cloud.appState?.payload[list] as Row[]).map((r) => r.name);

const tryToDelete = async (page: Page, name: string) => {
  await page
    .getByRole("button", { name: `Delete ${name} permanently` })
    .click();
  const popup = page.getByRole("dialog");
  await expect(popup).toContainText(`Delete ${name} permanently?`);
  await popup.getByRole("button", { name: "Delete permanently" }).click();
};

test("a place without jobs is deleted, one with jobs stays with its history", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page, { data: withArchived() });
  addDeletePermanently(cloud);
  const jobs = JSON.stringify(cloud.appState?.payload.jobs);
  await page.goto("/properties/");
  // Only archived places can be deleted.
  await expect(
    page.getByRole("button", { name: /^Delete .* permanently$/ })
  ).toHaveCount(2);

  await tryToDelete(page, "Casa Aurora");
  const popup = page.getByRole("dialog");
  await expect(popup).toContainText("Casa Aurora can't be deleted");
  await expect(popup).toContainText(
    "This place has 1 past job and 2 planned jobs, so it can't be deleted. It stays archived and its history is kept."
  );
  await popup.getByRole("button", { name: "OK" }).click();
  await expect(
    page.getByRole("button", { name: "Restore Casa Aurora" })
  ).toBeVisible();

  await tryToDelete(page, "Duomo Studio");
  await expect(page.getByText("Duomo Studio was deleted.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Restore Duomo Studio" })
  ).toHaveCount(0);
  expect(names(cloud, "properties")).not.toContain("Duomo Studio");
  expect(names(cloud, "properties")).toContain("Casa Aurora");
  expect(JSON.parse(jobs)).toHaveLength(
    (cloud.appState?.payload.jobs as Row[]).length
  );
});

test("an employee: the same, and the reports stay as they were", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page, { data: withArchived() });
  addDeletePermanently(cloud);
  const report = async () => {
    await page.goto("/reports/");
    await expect(page.getByRole("main")).toContainText("Belvedere Loft");
    return page.getByRole("main").innerText();
  };
  const before = await report();
  await page.goto("/employees/");
  await tryToDelete(page, "Bruno Example");
  await expect(page.getByRole("dialog")).toContainText(
    "This employee has 1 past job and 2 planned jobs"
  );
  await page.getByRole("button", { name: "OK" }).click();
  await tryToDelete(page, "Mistake Example");
  await expect(page.getByText("Mistake Example was deleted.")).toBeVisible();
  expect(names(cloud, "employees")).toContain("Bruno Example");
  expect(names(cloud, "employees")).not.toContain("Mistake Example");
  expect(await report()).toBe(before);
});

test("another device loses a deleted place too, and does not bring it back", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page, { data: withArchived() });
  addDeletePermanently(cloud);
  await page.goto("/properties/");
  await expect(
    page.getByRole("button", { name: "Restore Duomo Studio" })
  ).toBeVisible();
  // The other device deletes it.
  cloud.rpc.delete_permanently({ p_kind: "place", p_id: "p_duomo" });
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Restore Duomo Studio" })
  ).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(names(cloud, "properties")).not.toContain("Duomo Studio");
  await expect(
    page.getByRole("button", { name: "Restore Casa Aurora" })
  ).toBeVisible();
});

test("before the database has the new function, nothing is deleted", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page, { data: withArchived() });
  await page.goto("/properties/");
  await tryToDelete(page, "Duomo Studio");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "not switched on in the database yet"
  );
  expect(names(cloud, "properties")).toContain("Duomo Studio");
});

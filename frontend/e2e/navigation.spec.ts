import { expect, test } from "@playwright/test";
import { expectNoSidewaysScroll, useFakeCloud } from "./support/fake-cloud";

const pages = [
  { path: "/", link: "Dashboard", heading: "Dashboard" },
  { path: "/calendar/", link: "Schedule", heading: "Schedule" },
  { path: "/properties/", link: "Properties", heading: "Properties" },
  { path: "/employees/", link: "Employees", heading: "Employees" },
  { path: "/reports/", link: "Reports", heading: "Reports" },
  { path: "/settings/", link: "Settings", heading: "Settings" },
];

test("the menu opens every page and marks the current one", async ({
  page,
}, info) => {
  const phone = info.project.name === "phone-360";
  await useFakeCloud(page);
  await page.goto("/");
  for (const p of pages) {
    if (phone) await page.getByRole("button", { name: "Open menu" }).click();
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: p.link }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: p.heading })
    ).toBeVisible();
    if (phone) {
      await expect(nav).toHaveCount(0);
      await page.getByRole("button", { name: "Open menu" }).click();
    }
    await expect(nav.locator('[aria-current="page"]')).toHaveText(p.link);
    if (phone) await page.keyboard.press("Escape");
  }
});

for (const p of pages) {
  test(`${p.heading}: no sideways scroll and no page errors`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await useFakeCloud(page);
    await page.goto(p.path);
    await expect(
      page.getByRole("heading", { level: 1, name: p.heading })
    ).toBeVisible();
    await expectNoSidewaysScroll(page);
    expect(errors).toEqual([]);
  });
}

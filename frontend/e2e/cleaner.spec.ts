import { expect, test } from "@playwright/test";
import {
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
} from "./support/fake-cloud";

test("one tap records the clean and opens WhatsApp", async ({
  page,
  context,
}) => {
  const cloud = await useFakeCloud(page, { role: "employee" });
  await context.route("https://wa.me/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "WhatsApp" })
  );
  await page.goto("/");
  await expect(page.getByText("0 of 3 done")).toBeVisible();

  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Mark cleaned: Casa Aurora" }).click();
  const whatsapp = new URL((await popup).url());
  expect(whatsapp.origin + whatsapp.pathname).toBe(
    "https://wa.me/390000000099"
  );
  expect(whatsapp.searchParams.get("text")).toContain(
    "I have cleaned this place: Casa Aurora"
  );

  await expect(page.getByText("1 of 3 done")).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Casa Aurora" })
  ).toContainText("Cleaned");
  const taps = cloud.requests.filter((r) => r.path === "/api/cleans");
  expect(taps.map((r) => r.body)).toEqual([
    { apartmentId: "p_aurora", date: day(0) },
  ]);
});

test("the count goes back down when the server refuses the clean", async ({
  page,
  context,
}) => {
  const cloud = await useFakeCloud(page, { role: "employee" });
  cloud.cleanStatus = 500;
  await context.route("https://wa.me/**", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("link", { name: "Mark cleaned: Casa Aurora" }).click();
  await expect(
    page.locator('main [role="alert"], div.border[role="alert"]')
  ).toContainText("The server could not save this clean.");
  await expect(page.getByText("0 of 3 done")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Mark cleaned: Casa Aurora" })
  ).toBeVisible();
});

test("switching to tomorrow shows that day's places and count", async ({
  page,
}) => {
  await useFakeCloud(page, { role: "employee" });
  await page.goto("/");
  await page.getByRole("button", { name: /Tomorrow/ }).click();
  await expect(page.getByText("0 of 1 done")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveCount(1);
  await expectNoSidewaysScroll(page);
});

test("cards fit the screen and buttons are big enough to tap", async ({
  page,
}, info) => {
  const smallest = info.project.name === "phone-360" ? 44 : 36;
  await useFakeCloud(page, { role: "employee" });
  await page.goto("/");
  await expect(page.getByRole("listitem")).toHaveCount(3);
  await expectNoSidewaysScroll(page);
  for (const target of await page.locator("a:visible, button:visible").all()) {
    const box = await target.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(smallest);
  }
});

test("an empty day says so", async ({ page }) => {
  const cloud = await useFakeCloud(page, { role: "employee" });
  cloud.employeeHome.tomorrow = [];
  await page.goto("/");
  await page.getByRole("button", { name: /Tomorrow/ }).click();
  await expect(
    page.getByText("No apartments to clean tomorrow.")
  ).toBeVisible();
});

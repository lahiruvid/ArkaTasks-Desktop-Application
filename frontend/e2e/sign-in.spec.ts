import { expect, test } from "@playwright/test";
import { ADMIN_EMAIL, SUPABASE_URL, useFakeCloud } from "./support/fake-cloud";

test("signed out: both Google buttons are offered", async ({ page }) => {
  await useFakeCloud(page, { signedIn: false });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Owner sign-in with Google" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Employee sign-in with Google" })
  ).toBeVisible();
});

test("owner sign-in goes to Google through Supabase with PKCE", async ({
  page,
}) => {
  await useFakeCloud(page, { signedIn: false });
  await page.goto("/");
  const redirect = page.waitForRequest((r) =>
    r.url().startsWith(`${SUPABASE_URL}/auth/v1/authorize`)
  );
  await page.getByRole("button", { name: "Owner sign-in with Google" }).click();
  const url = new URL((await redirect).url());
  expect(url.searchParams.get("provider")).toBe("google");
  expect(url.searchParams.get("code_challenge")).toBeTruthy();
  expect(url.searchParams.get("redirect_to")).toMatch(
    /^http:\/\/127\.0\.0\.1:\d+\/$/
  );
});

test("an account that is not on the access list is refused", async ({
  page,
}) => {
  await useFakeCloud(page, { role: "none" });
  await page.goto("/");
  await expect(
    page.locator('main [role="alert"], div.border[role="alert"]')
  ).toContainText("is not on the ArkaTasks access list");
});

test("an admin gets the owner app, an employee gets only their own tiles", async ({
  page,
  browser,
}) => {
  await useFakeCloud(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  const context = await browser.newContext();
  const phone = await context.newPage();
  await useFakeCloud(phone, { role: "employee" });
  await phone.goto(page.url());
  await expect(
    phone.getByRole("heading", { name: "Anna Example" })
  ).toBeVisible();
  await expect(phone.getByRole("heading", { name: "Dashboard" })).toHaveCount(
    0
  );
  await expect(phone.getByText(ADMIN_EMAIL)).toHaveCount(0);
  await context.close();
});

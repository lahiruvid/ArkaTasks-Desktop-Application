import { expect, test } from "@playwright/test";
import {
  ADMIN_EMAIL,
  GOOD_CODE,
  SUPABASE_URL,
  useFakeCloud,
} from "./support/fake-cloud";
import { SIGN_IN_ADDRESS, useFakeDesktop } from "./support/fake-desktop";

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

test.describe("in the desktop app", () => {
  test("Google opens in the normal browser, and its answer signs the owner in", async ({
    page,
  }) => {
    await useFakeCloud(page, { signedIn: false });
    const desktop = await useFakeDesktop(page);
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Employee sign-in" })
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Owner sign-in" }).click();
    await expect(
      page.getByText("Finish the Google sign-in in your browser")
    ).toBeVisible();
    const opened = new URL(
      String(desktop.calls.find((c) => c.command === "open_sign_in")?.args.url)
    );
    expect(opened.pathname).toBe("/auth/v1/authorize");
    expect(opened.searchParams.get("provider")).toBe("google");
    expect(opened.searchParams.get("redirect_to")).toBe(SIGN_IN_ADDRESS);
    expect(opened.searchParams.get("code_challenge")).toBeTruthy();

    desktop.commands.take_auth_callback = () => ({
      code: GOOD_CODE,
      error: null,
    });
    await desktop.emit("auth-callback");
    await expect(
      page.getByRole("heading", { name: "Dashboard" })
    ).toBeVisible();
    await expect
      .poll(() => desktop.calls.find((c) => c.command === "finish_sign_in"))
      .toMatchObject({ args: { ok: true } });
  });

  test("a sign-in that did not finish offers another try", async ({ page }) => {
    await useFakeCloud(page, { signedIn: false });
    const desktop = await useFakeDesktop(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Owner sign-in" }).click();
    for (const answer of [
      { code: null, error: "The user cancelled" },
      { code: "old-code", error: null },
    ]) {
      desktop.calls.length = 0;
      desktop.commands.take_auth_callback = () => answer;
      await desktop.emit("auth-callback");
      await expect(page.getByRole("alert").first()).toHaveText(
        "Sign-in didn't finish."
      );
      await expect
        .poll(() => desktop.calls.find((c) => c.command === "finish_sign_in"))
        .toMatchObject({ args: { ok: false } });
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(
        page.getByText("Finish the Google sign-in in your browser")
      ).toBeVisible();
    }
    expect(desktop.calls.map((c) => c.command)).toContain("start_sign_in");
  });

  test("a browser that does not open is told, and nobody waits for it", async ({
    page,
  }) => {
    await useFakeCloud(page, { signedIn: false });
    const desktop = await useFakeDesktop(page);
    desktop.commands.open_sign_in = () => {
      throw "Could not open your browser.";
    };
    await page.goto("/");
    await page.getByRole("button", { name: "Owner sign-in" }).click();
    await expect(page.getByRole("alert").first()).toHaveText(
      "Could not open your browser."
    );
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(desktop.calls.at(-1)).toEqual({
      command: "finish_sign_in",
      args: { ok: false },
    });
  });

  test("the browser tab hears that this account may not get in", async ({
    page,
  }) => {
    await useFakeCloud(page, { signedIn: false, role: "none" });
    const desktop = await useFakeDesktop(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Owner sign-in" }).click();
    desktop.commands.take_auth_callback = () => ({
      code: GOOD_CODE,
      error: null,
    });
    await desktop.emit("auth-callback");
    await expect(page.getByRole("alert").first()).toContainText(
      "is not on the ArkaTasks access list"
    );
    await expect
      .poll(() => desktop.calls.find((c) => c.command === "finish_sign_in"))
      .toMatchObject({ args: { ok: false } });
  });
});

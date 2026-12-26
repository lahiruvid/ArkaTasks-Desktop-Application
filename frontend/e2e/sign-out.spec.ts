import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_EMAIL,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Sign out" });
const signInPage = (page: Page) =>
  page.getByRole("button", { name: "Owner sign-in with Google" });
const logouts = (cloud: FakeCloud) =>
  cloud.requests
    .map((r) => r.path)
    .filter((path) => path.startsWith("/auth/v1/logout"));

/** In the side menu, or behind the menu button on a phone. */
async function openSignOut(page: Page, isMobile: boolean) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
  await page
    .getByRole("button", { name: "Sign out", exact: true })
    .filter({ visible: true })
    .click();
  await expect(dialog(page)).toContainText(`signed in as ${ADMIN_EMAIL}`);
}

test("signing out on this device leaves the others alone", async ({
  page,
  isMobile,
}) => {
  const cloud = await useFakeCloud(page);
  await openSignOut(page, isMobile);
  await dialog(page)
    .getByRole("button", { name: /^On this device/ })
    .click();
  await expect(signInPage(page)).toBeVisible();
  expect(logouts(cloud)).toEqual(["/auth/v1/logout?scope=local"]);
});

test("signing out everywhere ends all sessions and says so", async ({
  page,
  isMobile,
}) => {
  const cloud = await useFakeCloud(page);
  await openSignOut(page, isMobile);
  await dialog(page)
    .getByRole("button", { name: /^Everywhere/ })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "You are signed out everywhere."
  );
  await expect(signInPage(page)).toBeVisible();
  expect(logouts(cloud)).toEqual(["/auth/v1/logout?scope=global"]);
});

test("signing out everywhere without an answer signs nobody out", async ({
  page,
  isMobile,
}) => {
  await useFakeCloud(page);
  await page.route("**/auth/v1/logout*", (route) => route.abort());
  await openSignOut(page, isMobile);
  await dialog(page)
    .getByRole("button", { name: /^Everywhere/ })
    .click();
  await expect(dialog(page).getByRole("alert")).toContainText(
    "you are still signed in everywhere"
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
});

test("an open app closes when its session was ended on another device", async ({
  page,
}) => {
  await useFakeCloud(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  // The hour of its access token is over, and the server refuses to give a new one.
  await page.evaluate(() => {
    const key = "arkatasks-auth";
    const session = JSON.parse(localStorage.getItem(key) ?? "{}") as object;
    const ended = { ...session, expires_at: 1, refresh_token: "ended" };
    localStorage.setItem(key, JSON.stringify(ended));
    window.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(signInPage(page)).toBeVisible();
  await expect(page.getByRole("status")).toContainText("You were signed out.");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toHaveCount(0);
});

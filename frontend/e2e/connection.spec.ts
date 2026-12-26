import { expect, test, type Page } from "@playwright/test";
import {
  day,
  expectNoSidewaysScroll,
  expireToken,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";
import { untilSynced, useFakeDesktop } from "./support/fake-desktop";

const bar = (page: Page, text: string) =>
  page.getByRole("status").filter({ hasText: text });
const assign = (page: Page, name: string, place: string) =>
  page.getByRole("button", { name: `Assign ${name} to ${place}` });
const uploads = ({ requests }: FakeCloud) =>
  requests.filter(
    ({ method, path }) => method !== "GET" && /app_state/.test(path)
  );

/** The app was open once on this computer. Its window is closed now, and its token is over. */
async function closedApp(page: Page): Promise<FakeCloud> {
  const cloud = await useFakeCloud(page);
  await page.goto("/calendar/");
  await expect(assign(page, "Carla Example", "Duomo Studio")).toBeEnabled();
  await expireToken(page);
  return cloud;
}

/** Windows tells the app that there is a network again. Otherwise it asks every 10 seconds. */
const networkIsBack = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("online")));

for (const { name, outage, text } of [
  { name: "no internet", outage: "no-internet", text: "No internet." },
  { name: "HTTP 503", outage: 503, text: "The server has a problem." },
  { name: "a stopped project", outage: 402, text: "The server has a problem." },
  {
    name: "an error page that nobody can read",
    outage: "unreadable",
    text: "The server has a problem.",
  },
] as const)
  test(`${name}: the owner gets in with the saved plan, view only`, async ({
    page,
  }) => {
    const cloud = await closedApp(page);
    cloud.outage = outage;
    await page.reload();
    await expect(bar(page, text)).toContainText("You see the saved plan.");
    await expect(page.getByText("Corte Verde Apartment").first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Save as default" })
    ).toBeDisabled();
    for (const cell of [
      page.getByRole("button", {
        name: "Carla Example, Duomo Studio: view only",
      }),
      page.getByRole("button", {
        name: "Bruno Example, Casa Aurora: assigned, view only",
      }),
      page.getByLabel("Single beds · Duomo Studio"),
    ])
      await expect(cell).toBeDisabled();
    await expectNoSidewaysScroll(page);

    cloud.outage = null;
    await networkIsBack(page);
    await expect(bar(page, "Online again.")).toBeVisible();
    await assign(page, "Carla Example", "Duomo Studio").click();
    await expect.poll(() => uploads(cloud).length).toBeGreaterThan(0);
    await expect(bar(page, "Online again.")).toHaveCount(0, {
      timeout: 10_000,
    });
  });

test("the internet goes away while the app is open", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/calendar/");
  await assign(page, "Carla Example", "Duomo Studio").click();
  await expect.poll(() => uploads(cloud).length).toBeGreaterThan(0);

  // The first change without the internet: it is saved here and waits.
  cloud.outage = "no-internet";
  await assign(page, "Carla Example", "Belvedere Loft").click();
  await expect(bar(page, "No internet.")).toBeVisible();
  const tick = page.getByRole("button", {
    name: "Carla Example, Belvedere Loft: assigned, view only",
  });
  await expect(tick).toBeDisabled();

  // Another computer goes on in the meantime.
  const job = (cloud.appState?.payload.jobs as Record<string, unknown>[]).find(
    (j) => j.id === "j4"
  );
  Object.assign(job ?? {}, {
    notes: "Keys at the bar",
    notes_at: new Date().toISOString(),
  });
  const sent = cloud.requests.length;
  await page.waitForTimeout(3000);
  expect(cloud.requests.length - sent, "requests in 3 seconds").toBeLessThan(5);

  cloud.outage = null;
  await networkIsBack(page);
  await expect(bar(page, "Online again.")).toBeVisible();
  await expect(page.getByText("Keys at the bar")).toBeVisible();
  await expect
    .poll(() =>
      (cloud.appState?.payload.jobs as Record<string, unknown>[]).filter(
        (j) => j.date === day(1)
      )
    )
    .toHaveLength(3);
});

test("one failed request does not lock the plan", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  await page.goto("/calendar/");
  await expect(assign(page, "Carla Example", "Duomo Studio")).toBeEnabled();
  let failures = 0;
  await page.route(/app_state/, (route) => {
    failures += 1;
    return failures === 1 ? route.abort() : route.fallback();
  });
  await assign(page, "Carla Example", "Duomo Studio").click();
  await expect.poll(() => uploads(cloud).length).toBeGreaterThan(0);
  expect(failures).toBeGreaterThan(1);
  await expect(bar(page, "No internet.")).toHaveCount(0);
});

test("the dashboard, the other pages and signing out without the internet", async ({
  page,
  isMobile,
}) => {
  const cloud = await closedApp(page);
  cloud.outage = "no-internet";
  await page.goto("/");
  await expect(bar(page, "No internet.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Assign a cleaner to Duomo Studio" })
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "WhatsApp cleaners" })
  ).toBeEnabled();

  await page.goto("/properties/");
  await expect(
    page.getByRole("button", { name: "Add property" })
  ).toBeDisabled();
  // Looking is fine.
  await page
    .getByRole("button", { name: "Edit Casa Aurora" })
    .filter({ visible: true })
    .click();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Save changes" })
  ).toBeDisabled();
  await page.keyboard.press("Escape");

  await page.goto("/employees/");
  await expect(
    page.getByRole("button", { name: "Add employee" })
  ).toBeDisabled();

  await page.goto("/settings/");
  await expect(bar(page, "No internet.")).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
  const signOut = page
    .getByRole("button", { name: "Sign out" })
    .filter({ visible: true });
  await signOut.click();
  await expect(
    page.getByRole("button", { name: /^Everywhere/ })
  ).toBeDisabled();
  await page.getByRole("button", { name: /^On this device/ }).click();
  await expect(page.getByText("Sign in to continue")).toBeVisible();
  await expect(page.getByText("This page continues by itself")).toBeVisible();

  cloud.outage = null;
  await networkIsBack(page);
  await expect(page.getByText("This page continues by itself")).toHaveCount(0);
  await expect(page.getByText("Sign in to continue")).toBeVisible();
});

test("somebody who is not allowed any more loses the plan when the internet is back", async ({
  page,
}) => {
  const cloud = await closedApp(page);
  cloud.outage = "no-internet";
  await page.reload();
  await expect(bar(page, "No internet.")).toBeVisible();
  cloud.rpc.my_access = () => [];
  cloud.outage = null;
  await networkIsBack(page);
  await expect(
    page.getByText("is not on the ArkaTasks access list")
  ).toBeVisible();
  await expect(page.getByText("Duomo Studio")).toHaveCount(0);
});

test("the desktop app syncs Krossbooking when the internet is back", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  const desktop = await useFakeDesktop(page);
  desktop.commands.kb_sync = () =>
    [day(0), day(1)].map((date) => ({
      day: date,
      rows: [],
      skipped: 0,
      not_found: [],
      warnings: [],
    }));
  await page.addInitScript(() => {
    localStorage.setItem(
      "arkatasks_krossbooking_accounts",
      JSON.stringify({
        first: {
          goodAt: new Date(Date.now() - 86_400_000).toISOString(),
          triedOn: null,
          error: null,
          rows: {},
        },
      })
    );
  });
  await untilSynced(desktop, () => page.goto("/calendar/"));
  await expireToken(page);

  cloud.outage = "no-internet";
  const before = desktop.calls.length;
  await page.reload();
  await expect(bar(page, "No internet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sync now" })).toBeDisabled();
  await page.waitForTimeout(1500);
  const commands = desktop.calls.slice(before).map((c) => c.command);
  expect(commands).not.toContain("kb_sync");
  expect(commands).not.toContain("heartbeat");

  cloud.outage = null;
  await untilSynced(desktop, () => networkIsBack(page));
  await expect(page.getByRole("button", { name: "Sync now" })).toBeEnabled();
});

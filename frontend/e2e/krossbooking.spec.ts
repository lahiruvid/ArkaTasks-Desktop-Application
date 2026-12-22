import { expect, test, type Page } from "@playwright/test";
import {
  addKrossbookingPlace,
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";
import { useFakeDesktop } from "./support/fake-desktop";

type Row = Record<string, unknown>;

const EXPIRED = "Krossbooking login expired, connect again.";

const row = (id: string, name: string, extra: Row = {}): Row => ({
  id,
  name,
  address: "Via Esempio 1",
  check_out: "",
  check_in: { date: day(0), time: "17:00" },
  guests: 5,
  beds_type: "",
  notes: "",
  ...extra,
});

const list = (...rows: Row[]) => ({ hotel_id: "demo-hotel", rows, skipped: 0 });

const places = (cloud: FakeCloud) =>
  (cloud.appState?.payload.properties ?? []) as Row[];
const jobs = (cloud: FakeCloud) =>
  (cloud.appState?.payload.jobs ?? []) as Row[];

const settings = (page: Page) =>
  page.getByRole("region", { name: "Krossbooking" });

/** As if this computer was connected and synced yesterday. */
const connectedBefore = (page: Page) =>
  page.addInitScript(() => {
    const key = "arkatasks_krossbooking_sync";
    if (localStorage.getItem(key)) return;
    const goodAt = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    localStorage.setItem(
      key,
      JSON.stringify({ goodAt, triedOn: null, error: null })
    );
  });

test.describe("in the browser", () => {
  test("Settings says where the sync runs, without buttons", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "101", "Suite Uno");
    await page.goto("/settings/");
    const section = settings(page);
    await expect(section.getByRole("status")).toContainText(
      "sync runs in the ArkaTasks desktop app"
    );
    await expect(section.getByRole("status")).toContainText(
      "1 place from Krossbooking"
    );
    await expect(section.getByRole("button")).toHaveCount(0);
    await expect(section.locator("input")).toHaveCount(0);
    await expect(page.getByText("Desktop app", { exact: true })).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });

  test("Properties: name from Krossbooking, beds and prices from the owner", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "101", "Suite Uno");
    await page.goto("/properties/");
    await expect(
      page.getByText("Via Esempio 1").filter({ visible: true })
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Edit Suite Uno" })
      .filter({ visible: true })
      .click();
    const form = page.getByRole("dialog");
    await expect(form.getByText("managed by Krossbooking")).toBeVisible();
    await expect(form.getByLabel("Place name")).not.toBeEditable();

    await form.getByLabel("Owner", { exact: true }).click();
    await page.getByRole("option", { name: "Owner One" }).click();
    await form.getByLabel("Size").click();
    await page.getByRole("option", { name: "Bilocale", exact: true }).click();
    await form.getByLabel("Double beds").fill("2");
    await form.getByLabel("Owner pay").fill("80");
    await form.getByLabel("Employee pay").fill("40");
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect
      .poll(() => places(cloud).find((p) => p.name === "Suite Uno"))
      .toMatchObject({
        owner_amount: 80,
        double_beds: 2,
        address: "Via Esempio 1",
        external_source: "krossbooking",
        external_key: "kb:demo-hotel:101",
      });
  });

  test("the schedule shows Krossbooking places first, then the owner's", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    addKrossbookingPlace(cloud, "102", "Zeta Suite");
    addKrossbookingPlace(cloud, "101", "Alfa Suite");
    await page.goto("/calendar/");
    await expect(page.getByText("1 of 6 places have cleaners")).toBeVisible();
    await expect(page.getByRole("rowheader")).toHaveText([
      "From Krossbooking (2)",
      "Added by you (4)",
    ]);
    const rows = await page
      .locator("tbody tr[aria-label]")
      .evaluateAll((all) => all.map((r) => r.getAttribute("aria-label")));
    expect(rows).toEqual([
      "Alfa Suite, From Krossbooking",
      "Zeta Suite, From Krossbooking",
      "Belvedere Loft, Added by you",
      "Casa Aurora, Added by you",
      "Corte Verde Apartment with a long name, Added by you",
      "Duomo Studio, Added by you",
    ]);

    await page
      .getByRole("button", { name: "Assign Anna Example to Alfa Suite" })
      .click();
    await expect(page.getByText("2 of 6 places have cleaners")).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test("without Krossbooking places the schedule has one group", async ({
    page,
  }) => {
    await useFakeCloud(page);
    await page.goto("/calendar/");
    await expect(page.getByRole("rowheader")).toHaveText(["Added by you (4)"]);
  });
});

test.describe("in the desktop app", () => {
  test("connect, then the places and jobs are there", async ({ page }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    desktop.commands.kb_connect = () => ({
      ...list(
        row("101", "Suite Uno", {
          check_out: "10:00",
          beds_type: "2 double",
          notes: "<img src=x onerror=alert(1)> Late key",
        }),
        row("102", "Suite Due", { check_in: { date: day(1), time: null } })
      ),
      skipped: 1,
    });
    await page.goto("/settings/");
    const section = settings(page);
    await expect(section.getByText("Not connected yet")).toBeVisible();
    await expect(section.getByRole("button", { name: "Sync now" })).toHaveCount(
      0
    );
    await section.getByRole("button", { name: "Connect Krossbooking" }).click();
    await expect(section.getByRole("status").first()).toHaveText(
      "2 places read, 2 new. 2 new jobs, 0 changed. 1 row could not be read and was left out."
    );
    await expect(section.getByText("Last good sync:")).toBeVisible();
    await expect(section.locator("input[type=password]")).toHaveCount(0);
    expect(desktop.calls.find((c) => c.command === "kb_connect")?.args).toEqual(
      { today: day(0) }
    );
    await expect.poll(() => places(cloud).length).toBe(6);
    const job = jobs(cloud).find((j) => j.place_name === "Suite Uno");
    expect(job).toMatchObject({
      date: day(0),
      status: "pending",
      job_assignments: [],
    });

    // Today's dashboard: Suite Uno waits for a cleaner, with its check-in time.
    await page.goto("/");
    const card = page.getByRole("listitem", { name: "Suite Uno", exact: true });
    await expect(card).toContainText("Check-in 17:00 · 5 guests");
    await expect(card).toContainText("No cleaner yet");

    // The list's text is shown as text, never as HTML.
    await page.goto(`/calendar/?date=${day(0)}`);
    await page.getByRole("button", { name: "Details · Suite Uno" }).click();
    await expect(page.getByRole("dialog")).toContainText(
      "Check-out 10:00 · Beds: 2 double · <img src=x onerror=alert(1)> Late key"
    );
    await expect(page.locator("img[src=x]")).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });

  test("Sync now twice makes no doubles", async ({ page }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => list(row("101", "Suite Uno"));
    await page.goto("/settings/");
    const section = settings(page);
    for (let i = 0; i < 2; i++) {
      await section.getByRole("button", { name: "Sync now" }).click();
      await expect(section.getByRole("status").first()).toHaveText(
        "1 place read, 0 new. 0 new jobs, 0 changed."
      );
    }
    await expect.poll(() => places(cloud).length).toBe(5);
    expect(jobs(cloud).filter((j) => j.place_name === "Suite Uno").length).toBe(
      1
    );
  });

  test("syncs once a day when the app opens", async ({ page }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => list(row("101", "Suite Uno"));
    const syncs = () => desktop.calls.filter((c) => c.command === "kb_sync");
    await page.goto("/");
    await expect(
      page.getByRole("listitem", { name: "Suite Uno", exact: true })
    ).toBeVisible();
    expect(syncs()).toHaveLength(1);
    await page.reload();
    await expect(
      page.getByRole("listitem", { name: "Suite Uno", exact: true })
    ).toBeVisible();
    await page.waitForTimeout(500);
    expect(syncs()).toHaveLength(1);
    expect(desktop.calls.map((c) => c.command)).toContain("heartbeat");
  });

  test("an expired login: the reason on every page, nothing changed, connect again", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await connectedBefore(page);
    desktop.commands.kb_sync = () => {
      throw EXPIRED;
    };
    await page.goto("/");
    await expect(page.getByText(EXPIRED)).toBeVisible();
    // Next to the side menu, not behind it.
    const menu = page.getByRole("complementary");
    const menuEnd = (await menu.isVisible())
      ? (await menu.boundingBox())!.width
      : 0;
    expect(
      (await page.getByText(EXPIRED).boundingBox())!.x
    ).toBeGreaterThanOrEqual(menuEnd);
    expect(places(cloud)).toHaveLength(4);
    await expectNoSidewaysScroll(page);
    await page
      .getByRole("link", { name: "Open Krossbooking settings" })
      .click();
    await expect(settings(page).getByRole("alert")).toHaveText(EXPIRED);

    desktop.commands.kb_connect = () => list(row("101", "Suite Uno"));
    await settings(page)
      .getByRole("button", { name: "Connect Krossbooking" })
      .click();
    await expect(settings(page).getByRole("status").first()).toContainText(
      "1 place read"
    );
    await expect(page.getByText(EXPIRED)).toHaveCount(0);
  });

  test("the address and the tick boxes are saved", async ({ page }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    desktop.commands.kb_settings_get = () => ({
      hotel_id: "",
      options: { arr: true, dep: false, per: false, emp: false },
    });
    desktop.commands.kb_settings_save = ({ hotelId, options }) => {
      if (hotelId === "example.com")
        throw "This is not a Krossbooking address.";
      return { hotel_id: "demo-hotel", options };
    };
    await page.goto("/settings/");
    const section = settings(page);
    const connect = section.getByRole("button", {
      name: "Connect Krossbooking",
    });
    const save = section.getByRole("button", {
      name: "Save Krossbooking settings",
    });
    await expect(connect).toBeDisabled();
    await expect(save).toBeDisabled();
    await section.getByLabel("Krossbooking address").fill("example.com");
    await save.click();
    await expect(section.getByRole("alert")).toContainText(
      "not a Krossbooking address"
    );
    await section
      .getByLabel("Krossbooking address")
      .fill("https://demo-hotel.krossbooking.com/admin/");
    await expect(section.getByLabel("arr")).toBeChecked();
    await section.getByLabel("dep").check();
    await save.click();
    await expect(section.getByText("Saved.")).toBeVisible();
    await expect(section.getByLabel("Krossbooking address")).toHaveValue(
      "https://demo-hotel.krossbooking.com"
    );
    await expect(connect).toBeEnabled();
    expect(desktop.calls.at(-1)?.args.options).toEqual({
      arr: true,
      dep: true,
      per: false,
      emp: false,
    });
    await expectNoSidewaysScroll(page);
  });

  test("update address and Sentry DSN: checked, saved, then restart", async ({
    page,
  }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await page.goto("/settings/");
    const section = page.getByRole("region", { name: "App connection" });
    await section.getByLabel("Update address").fill("http://example.test/x");
    await expect(section.getByRole("alert")).toContainText("https://");
    await expect(
      section.getByRole("button", { name: "Save desktop settings" })
    ).toBeDisabled();
    await section.getByLabel("Update address").fill("https://example.test/x");
    await section
      .getByRole("button", { name: "Save desktop settings" })
      .click();
    await expect(
      section.getByText("Saved, restart the app to use it.")
    ).toBeVisible();
    await section.getByRole("button", { name: "Restart now" }).click();
    await expect
      .poll(() => desktop.calls.map((c) => c.command))
      .toContain("app_restart");
  });

  test("shows when an update is being installed", async ({ page }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(async () => {
      await desktop.emit("update-status", {
        state: "installing",
        new_version: "1.1.0",
        last_check: null,
      });
      await expect(page.getByText("Installing version 1.1.0")).toBeVisible({
        timeout: 500,
      });
    }).toPass();
  });

  test("Google sign-in goes through the normal browser and comes back", async ({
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
    expect(opened.searchParams.get("redirect_to")).toBe(
      "arkatasks://auth-callback"
    );
    expect(opened.searchParams.get("code_challenge")).toBeTruthy();

    desktop.commands.take_auth_callback = () => ({
      code: null,
      error: "Google sign-in was cancelled.",
    });
    await desktop.emit("auth-callback");
    await expect(page.getByText("Google sign-in was cancelled.")).toBeVisible();
  });
});

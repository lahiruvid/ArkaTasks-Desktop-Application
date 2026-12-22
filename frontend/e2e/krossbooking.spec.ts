import { expect, test, type Page } from "@playwright/test";
import {
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";
import { useFakeDesktop } from "./support/fake-desktop";

type Row = Record<string, unknown>;

const account = (extra: Row = {}): Row => ({
  id: "11111111-1111-4111-8111-111111111111",
  label: "Main building",
  hotel_id: "demo-hotel",
  username: "sync-user",
  enabled: true,
  last_sync_at: "2026-06-01T08:00:00.000Z",
  last_status: "ok",
  last_error: null,
  ...extra,
});

const pulled = (id: string, name: string, extra: Row = {}): Row => ({
  source_key: `kb:demo-hotel:${id}`,
  name,
  single_beds: 1,
  double_beds: 1,
  size_hint: null,
  removed: false,
  ...extra,
});

const synced = (extra: Row = {}): Row => ({
  account_id: account().id,
  label: "Main building",
  ok: true,
  found: 2,
  new: 2,
  removed: 0,
  error: null,
  ...extra,
});

const places = (cloud: FakeCloud) =>
  (cloud.appState?.payload.properties ?? []) as Row[];

const settings = (page: Page) =>
  page.getByRole("region", { name: "Krossbooking" });

test.describe("in the browser", () => {
  test("logins are read-only and the note says where sync runs", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    cloud.tables.kb_accounts = [
      account(),
      account({
        id: "22222222-2222-4222-8222-222222222222",
        label: "Second building",
        last_status: "error",
        last_error: "Krossbooking refused this username or password.",
        enabled: false,
      }),
    ];
    await page.goto("/settings/");
    const section = settings(page);
    await expect(
      section.getByText("Krossbooking sync runs in the ArkaTasks desktop app")
    ).toBeVisible();
    const second = section.getByRole("listitem", { name: "Second building" });
    await expect(second.getByText("Error", { exact: true })).toBeVisible();
    await expect(second.getByText("refused this username")).toBeVisible();
    await expect(section.getByRole("button")).toHaveCount(0);
    await expect(section.getByRole("switch")).toHaveCount(0);
    await expect(section.locator("input")).toHaveCount(0);
    await expect(page.getByText("Desktop app", { exact: true })).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });

  test("says what to do when the database has no Krossbooking tables", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    cloud.missingTables.add("kb_accounts").add("kb_properties");
    await page.goto("/settings/");
    await expect(settings(page).getByRole("alert")).toContainText(
      "Run the newest schema.sql in Supabase"
    );
    await page.goto("/properties/");
    await expect(
      page.getByText("Casa Aurora").filter({ visible: true })
    ).toBeVisible();
    expect(places(cloud)).toHaveLength(4);
  });

  test("pulled places show up in Properties, with name and beds read-only", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    cloud.tables.kb_properties = [
      pulled("101", "Suite Uno"),
      pulled("102", "Gone before", { removed: true }),
    ];
    await page.goto("/properties/");
    await page
      .getByRole("button", { name: "Edit Suite Uno" })
      .filter({ visible: true })
      .click();
    const form = page.getByRole("dialog");
    await expect(form.getByText("managed by Krossbooking")).toBeVisible();
    for (const label of ["Place name", "Single beds", "Double beds"])
      await expect(form.getByLabel(label)).not.toBeEditable();

    await form.getByLabel("Owner", { exact: true }).click();
    await page.getByRole("option", { name: "Owner One" }).click();
    await form.getByLabel("Size").click();
    await page.getByRole("option", { name: "Bilocale", exact: true }).click();
    await form.getByLabel("Owner pay").fill("80");
    await form.getByLabel("Employee pay").fill("40");
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect
      .poll(() => places(cloud).find((p) => p.name === "Suite Uno"))
      .toMatchObject({
        owner_amount: 80,
        external_source: "krossbooking",
        external_key: "kb:demo-hotel:101",
      });

    // The same rows again: still one copy, and the owner's price stays.
    await page.reload();
    await expect(
      page
        .getByRole("button", { name: "Edit Suite Uno" })
        .filter({ visible: true })
    ).toHaveCount(1);
    expect(places(cloud)).toHaveLength(5);
    expect(places(cloud).find((p) => p.name === "Suite Uno")).toMatchObject({
      owner_amount: 80,
    });
  });

  test("the schedule shows Krossbooking places first, then the owner's", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    cloud.tables.kb_properties = [
      pulled("102", "Zeta Suite"),
      pulled("101", "Alfa Suite"),
    ];
    await page.goto("/calendar/");
    await expect(page.getByText("1 of 6 places have cleaners")).toBeVisible();
    const headers = page.getByRole("rowheader");
    await expect(headers).toHaveText([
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

  test("a removed place that is still in the schedule is flagged, not archived", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    cloud.tables.kb_properties = [pulled("101", "Suite Uno")];
    await page.goto("/calendar/");
    await page
      .getByRole("button", { name: "Assign Anna Example to Suite Uno" })
      .click();
    await expect
      .poll(() => places(cloud).some((p) => p.name === "Suite Uno"))
      .toBe(true);
    await expect
      .poll(() =>
        ((cloud.appState?.payload.jobs ?? []) as Row[]).some(
          (j) => j.place_name === "Suite Uno" && j.date === day(1)
        )
      )
      .toBe(true);

    cloud.tables.kb_properties = [
      pulled("101", "Suite Uno", { removed: true }),
    ];
    await page.goto("/settings/");
    await expect(
      settings(page).getByText("still in the schedule")
    ).toContainText("Suite Uno");
    await page.goto("/properties/");
    await expect(
      page.getByText("No longer in Krossbooking").filter({ visible: true })
    ).toBeVisible();
  });
});

test.describe("in the desktop app", () => {
  test("add a login: test it, save it, sync it", async ({ page }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    cloud.rpc.kb_add_account = (args) => {
      cloud.tables.kb_accounts = [
        account({
          label: args.p_label,
          hotel_id: args.p_hotel_id,
          username: args.p_username,
          last_status: "never",
          last_sync_at: null,
        }),
      ];
      return account().id;
    };
    desktop.commands.kb_test_login = (args) => {
      if (args.password !== "right-password")
        throw "Krossbooking refused this username or password.";
      return null;
    };
    desktop.commands.kb_sync_account = () => {
      cloud.tables.kb_properties = [
        pulled("101", "Suite Uno"),
        pulled("102", "Suite Due"),
      ];
      return synced();
    };
    await page.goto("/settings/");
    const section = settings(page);
    await expect(section.getByText("No Krossbooking login yet")).toBeVisible();
    await section.getByRole("button", { name: "Add login" }).click();

    const form = page.getByRole("dialog");
    await expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
    await form.getByLabel("Label").fill("Main building");
    await form
      .getByLabel("Hotel ID")
      .fill("https://Demo-Hotel.krossbooking.com/v6/");
    await form.getByLabel("Username").fill("sync-user");
    await form.getByLabel("Password").fill("wrong-password");
    await form.getByRole("button", { name: "Test login" }).click();
    await expect(form.getByRole("alert")).toContainText("refused");
    await form.getByLabel("Password").fill("right-password");
    await form.getByRole("button", { name: "Test login" }).click();
    await expect(form.getByText("The login works.")).toBeVisible();
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toBeHidden();

    const login = section.getByRole("listitem", { name: "Main building" });
    await expect(login.getByText("Never synced")).toBeVisible();
    expect(
      desktop.calls.filter((c) => c.command === "kb_save_password")
    ).toEqual([
      {
        command: "kb_save_password",
        args: { accountId: account().id, password: "right-password" },
      },
    ]);

    await login.getByRole("button", { name: "Sync now" }).click();
    await expect(section.getByRole("status").first()).toHaveText(
      "2 places found, 2 new, 0 renamed, 0 removed."
    );
    await expect.poll(() => places(cloud).length).toBe(6);

    // The password went to the Rust side only.
    expect(JSON.stringify(cloud.requests)).not.toContain("right-password");
    const stored = await page.evaluate(() =>
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }])
    );
    expect(stored).not.toContain("right-password");
    await expectNoSidewaysScroll(page);
  });

  test("turn off, rename and remove a login", async ({ page }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    cloud.tables.kb_accounts = [account()];
    cloud.rpc.kb_update_account = (args) => {
      cloud.tables.kb_accounts = [
        account({ label: args.p_label, enabled: args.p_enabled }),
      ];
      return null;
    };
    cloud.rpc.kb_delete_account = () => {
      cloud.tables.kb_accounts = [];
      return null;
    };
    await page.goto("/settings/");
    const section = settings(page);
    await section.getByRole("switch", { name: "Sync Main building" }).click();
    await expect(section.getByRole("switch")).not.toBeChecked();
    await expect(
      section.getByRole("button", { name: "Sync now" })
    ).toBeDisabled();

    await section.getByRole("button", { name: "Edit label" }).click();
    await page.getByRole("dialog").getByLabel("Label").fill("Old town");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Save" })
      .click();
    await expect(
      section.getByRole("heading", { name: "Old town" })
    ).toBeVisible();

    await section.getByRole("button", { name: "Remove" }).click();
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText("saved password from this computer");
    await confirm.getByRole("button", { name: "Remove login" }).click();
    await expect(section.getByText("No Krossbooking login yet")).toBeVisible();
    expect(desktop.calls.map((c) => c.command)).toContain("kb_delete_password");
  });

  test("a failed sync shows a plain error and changes no place", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    cloud.tables.kb_accounts = [account()];
    desktop.commands.kb_sync_account = () =>
      synced({
        ok: false,
        found: 0,
        new: 0,
        error: "Krossbooking did not answer. Try again later.",
      });
    await page.goto("/settings/");
    await settings(page).getByRole("button", { name: "Sync now" }).click();
    await expect(settings(page).getByRole("alert")).toHaveText(
      "Main building: Krossbooking did not answer. Try again later."
    );
    expect(places(cloud)).toHaveLength(4);
  });

  test("syncs by itself when the app opens", async ({ page }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    desktop.commands.kb_sync_all = () => {
      cloud.tables.kb_properties = [pulled("101", "Suite Uno")];
      return [synced({ found: 1, new: 1 })];
    };
    await page.goto("/properties/");
    await expect(
      page
        .getByRole("button", { name: "Edit Suite Uno" })
        .filter({ visible: true })
    ).toBeVisible();
    expect(desktop.calls.map((c) => c.command)).toContain("heartbeat");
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

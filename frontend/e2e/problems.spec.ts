import { expect, test, type Page } from "@playwright/test";
import { useFakeCloud } from "./support/fake-cloud";
import {
  ACCOUNT,
  useFakeDesktop,
  type FakeDesktop,
} from "./support/fake-desktop";

/** A project of Sentry that does not exist. The page must never call it itself. */
const SENTRY = {
  dsn: "https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.example.test/2",
  release: "arkatasks-desktop@0.0.0",
};

const sent = (desktop: FakeDesktop, command: string) =>
  desktop.calls.filter((c) => c.command === command).map((c) => c.args);
const recordings = (desktop: FakeDesktop) =>
  sent(desktop, "send_replay").map((args) => String(args.text));

/** Waits until a session is long enough to be sent, then a problem happens. */
async function problem(page: Page, desktop: FakeDesktop) {
  const before = recordings(desktop).length;
  await expect(async () => {
    await desktop.emit("sentry-issue");
    expect(recordings(desktop).length).toBeGreaterThan(before);
  }).toPass({ timeout: 20_000 });
}

test.describe("screen recording", () => {
  // One in ten is recorded from the start. Here none is, so that only a problem sends it.
  test.beforeEach(({ page }) =>
    page.addInitScript(() => {
      Math.random = () => 0.99;
    })
  );

  test("starts only with a DSN, and never in the browser", async ({
    page,
    browser,
  }) => {
    await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    await page.goto("/");
    await expect.poll(() => sent(desktop, "replay_settings").length).toBe(1);
    await desktop.emit("sentry-issue");
    await page.waitForTimeout(500);
    expect(sent(desktop, "replay_started")).toEqual([]);
    expect(recordings(desktop)).toEqual([]);

    const context = await browser.newContext();
    const web = await context.newPage();
    const scripts: string[] = [];
    web.on("request", (r) => scripts.push(r.url()));
    await useFakeCloud(web);
    await web.goto(page.url());
    await expect(web.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    const code = await Promise.all(
      scripts
        .filter((url) => url.endsWith(".js"))
        .map(async (url) => (await web.request.get(url)).text())
    );
    expect(code.some((text) => text.includes("replay_event"))).toBe(false);
    await context.close();
  });

  test("a problem sends the last minute, with every text hidden", async ({
    page,
  }) => {
    test.slow();
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    desktop.commands.replay_settings = () => SENTRY;
    desktop.commands.kb_settings_get = () => ({
      accounts: [{ ...ACCOUNT, name: "Account Secret" }],
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Dashboard" })
    ).toBeVisible();
    // Until there is a problem nothing leaves the computer.
    await expect.poll(() => sent(desktop, "replay_started").length).toBe(1);
    const [{ id }] = sent(desktop, "replay_started");
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(recordings(desktop)).toEqual([]);

    const pages = [
      ["Schedule", "Casa Aurora"],
      ["Properties", "Owner One"],
      ["Employees", "Anna Example"],
      ["Reports", "Detail"],
      ["Settings", "Example Cleaning"],
    ];
    for (const [name] of pages) {
      const menu = page.getByRole("button", { name: "Open menu" });
      if (await menu.isVisible()) await menu.click();
      await page.getByRole("link", { name }).first().click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      await page.waitForTimeout(300);
    }
    const typed = "typed by the owner";
    await page
      .getByLabel(/company name/i)
      .first()
      .fill(typed);
    await problem(page, desktop);

    // Not `toContain`: a failure would print the whole recording.
    const all = recordings(desktop).join("\n");
    const has = (text: string) => all.includes(text);
    for (const part of [
      '"replay_event"',
      '"replay_recording"',
      SENTRY.release,
      String(id),
      "***",
    ])
      expect(has(part), part).toBe(true);
    // The recording shows shapes and clicks, but nobody's data.
    for (const secret of [
      ...["Casa Aurora", "Belvedere", "Corte Verde", "Duomo", "Owner One"],
      ...["Anna", "Bruno", "Carla", "Example Cleaning", "Account Secret"],
      ...["390000000001", "390000000099", "@example.com", typed],
      ...["sb_publishable", "project.example.test"],
    ])
      expect(has(secret), secret).toBe(false);
    expect(has('"infer_ip":"never"'), "the computer's address").toBe(true);
    // The names were on the screen all right.
    expect(JSON.stringify(cloud.appState?.payload)).toContain("Casa Aurora");
    expect(cloud.requests.filter((r) => r.path.includes("envelope"))).toEqual(
      []
    );
  });
});

test.describe("problems", () => {
  test("a screen that fails, and a request that is refused, are told once", async ({
    page,
  }) => {
    const cloud = await useFakeCloud(page);
    const desktop = await useFakeDesktop(page);
    cloud.missingTables.add("clean_outbox");
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Dashboard" })
    ).toBeVisible();
    await page.evaluate(() => {
      const broken = () => {
        throw new TypeError("rows is undefined");
      };
      for (let i = 0; i < 3; i++) setTimeout(broken);
      void Promise.reject(new Error("no answer"));
    });
    const problems = () =>
      sent(desktop, "report_problem").map((a) => a.problem as object);
    await expect.poll(problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          step: "screen",
          title: "Screen error: TypeError rows is undefined",
          detail: expect.stringMatching(/^\s*at /),
        }),
        expect.objectContaining({ title: "Screen error: no answer" }),
        expect.objectContaining({
          step: "supabase",
          title: "Supabase: clean_outbox failed with HTTP 404",
          detail: expect.stringContaining("PGRST205"),
        }),
      ])
    );
    expect(problems().length).toBe(3);
  });
});

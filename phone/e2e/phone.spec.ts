import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { Day, Place } from "../src/day";

const SUPABASE = "https://project.example.test";
const PUBLIC_KEY =
  "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";

const italyDay = (offset = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(
    new Date(Date.now() + offset * 86_400_000)
  );

const place = (name: string, extra: Partial<Place> = {}): Place => ({
  jobId: `j_${name}`,
  name,
  singleBeds: 1,
  doubleBeds: 1,
  isCleaned: false,
  isKrossbooking: true,
  checkOut: "10:00",
  checkInDate: italyDay(),
  checkInTime: "15:00",
  guests: 3,
  cleaners: [{ name: "Giulia Example", color: "#0d9488" }],
  isNew: false,
  ...extra,
});

const plan = (): Day => ({
  day: italyDay(),
  company: "Example Cleaning",
  syncedAt: new Date().toISOString(),
  failed: 0,
  places: [
    place("Via Rizzoli 16", {
      checkInDate: italyDay(1),
      checkInTime: "16:00",
      isCleaned: true,
    }),
    place("Via Zamboni 12", {
      cleaners: [
        { name: "Giulia Example", color: "#0d9488" },
        { name: "Marco Example", color: null },
      ],
    }),
    place("Via Santo Stefano 8", { isNew: true, singleBeds: 0, guests: 4 }),
    place("Own place", {
      isKrossbooking: false,
      checkOut: null,
      checkInDate: null,
      checkInTime: null,
      guests: null,
      cleaners: [],
    }),
  ],
});

type Server = {
  day: Day;
  /** What is wrong with it */
  fails: "nothing" | "refused" | "offline" | "alerts";
  calls: { name: string; args: Record<string, unknown> }[];
};

const session = () => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
  const user = {
    id: "00000000-0000-4000-8000-000000000001",
    email: "owner@example.com",
    aud: "authenticated",
  };
  return {
    access_token: `${part({ alg: "none" })}.${part({ sub: user.id, exp })}.sig`,
    refresh_token: "refresh",
    token_type: "bearer",
    expires_in: 21600,
    expires_at: exp,
    user,
  };
};

async function start(
  page: Page,
  {
    permission = "granted",
    answer = "granted",
    signedIn = true,
  }: {
    permission?: NotificationPermission;
    answer?: NotificationPermission;
    signedIn?: boolean;
  } = {}
): Promise<Server> {
  const server: Server = { day: plan(), fails: "nothing", calls: [] };
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy"))
      throw new Error(message.text());
  });
  await page.route(`${SUPABASE}/**`, async (route) => {
    const url = new URL(route.request().url());
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
    };
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (server.fails === "offline") return route.abort("internetdisconnected");
    const args = (route.request().postDataJSON() ?? {}) as Record<
      string,
      unknown
    >;
    const name = url.pathname.split("/").pop() ?? "";
    server.calls.push({ name, args });
    const reply = (status: number, json: unknown) =>
      route.fulfill({ status, json, headers });
    if (server.fails === "refused" && url.pathname.startsWith("/rest"))
      return reply(403, { code: "42501", message: "Only an admin" });
    if (name === "phone_day") return reply(200, server.day);
    if (name === "phone_alert_seen") {
      for (const p of server.day.places)
        if (p.jobId === args.p_job) p.isNew = false;
      return route.fulfill({ status: 204, headers });
    }
    if (name === "phone-alerts")
      return server.fails === "alerts"
        ? reply(500, { error: "x" })
        : reply(200, { publicKey: PUBLIC_KEY, result: "sent" });
    if (name === "token") return reply(200, session());
    return route.fulfill({ status: 204, headers });
  });
  await page.addInitScript(
    ([saved, first, next]) => {
      if (saved && !localStorage.getItem("fake")) {
        localStorage.setItem("fake", "1");
        localStorage.setItem("arkatasks-phone", saved);
      }
      const w = window as unknown as Record<string, unknown>;
      let now = first;
      Object.defineProperty(Notification, "permission", { get: () => now });
      Notification.requestPermission = () => {
        w.wasPressed = navigator.userActivation.isActive;
        now = next as NotificationPermission;
        return Promise.resolve(now as NotificationPermission);
      };
      // The real push service cannot be reached from a test.
      let subscription: unknown = null;
      PushManager.prototype.getSubscription = () =>
        Promise.resolve(subscription as PushSubscription | null);
      PushManager.prototype.subscribe = (options) => {
        subscription = {
          endpoint: "https://web.push.apple.com/one",
          options,
          toJSON: () => ({
            endpoint: "https://web.push.apple.com/one",
            keys: { p256dh: "p", auth: "a" },
          }),
          unsubscribe: () => {
            subscription = null;
            return Promise.resolve(true);
          },
        };
        return Promise.resolve(subscription as PushSubscription);
      };
      navigator.setAppBadge = (n) => {
        w.badge = n;
        return Promise.resolve();
      };
      navigator.clearAppBadge = () => {
        w.badge = 0;
        return Promise.resolve();
      };
    },
    [signedIn ? JSON.stringify(session()) : "", permission, answer] as const
  );
  return server;
}

const badge = (page: Page) =>
  page.evaluate(() => (window as unknown as { badge?: number }).badge);
const card = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ hasText: name });
const names = (server: Server) => server.calls.map((c) => c.name);

test("shows today's places: the new check-in in red on top", async ({
  page,
}) => {
  const server = await start(page);
  await page.goto("/");
  await expect(page.getByText(/^Updated \d\d:\d\d$/)).toBeVisible();
  const red = page.getByRole("list", { name: "New check-ins" });
  await expect(red).toContainText("Via Santo Stefano 8");
  await expect(red).toContainText("In 15:00");
  await expect(red).toContainText("4 guests");
  await expect(card(page, "Via Zamboni 12")).toContainText("Same-day check-in");
  await expect(card(page, "Via Zamboni 12")).toContainText(/Giulia,\s*Marco/);
  await expect(
    card(page, "Via Rizzoli 16").getByLabel("Cleaned")
  ).toBeVisible();
  await expect(card(page, "Own place")).toContainText("No cleaner yet");
  await expect(page.locator(".summary")).toHaveText(
    /4 places2 check-in today2 later/
  );
  expect(await badge(page)).toBe(1);

  await red.getByRole("button", { name: "OK, I saw it" }).click();
  await expect(red).toBeHidden();
  await expect(card(page, "Via Santo Stefano 8")).toContainText(
    "Same-day check-in"
  );
  expect(await badge(page)).toBe(0);
  expect(server.calls).toContainEqual({
    name: "phone_alert_seen",
    args: { p_job: "j_Via Santo Stefano 8" },
  });
});

test("saves the address of the phone at every start", async ({ page }) => {
  const server = await start(page);
  await page.goto("/");
  await expect.poll(() => names(server)).toContain("phone_subscribe");
  expect(server.calls.find((c) => c.name === "phone_subscribe")?.args).toEqual({
    p_endpoint: "https://web.push.apple.com/one",
    p_p256dh: "p",
    p_auth: "a",
  });
});

test("turns the alerts on with one press", async ({ page }) => {
  const server = await start(page, { permission: "default" });
  await page.goto("/");
  await page.getByRole("button", { name: "Turn on alerts" }).click();
  await expect(page.getByText("Via Zamboni 12")).toBeVisible();
  // An iPhone asks only directly after a press.
  expect(await page.evaluate("wasPressed")).toBe(true);
  expect(server.calls).toContainEqual({
    name: "phone-alerts",
    args: {
      action: "test",
      phone: {
        endpoint: "https://web.push.apple.com/one",
        p256dh: "p",
        auth: "a",
      },
    },
  });
});

test("says when the alerts are off, and shows the places anyway", async ({
  page,
}) => {
  await start(page, { permission: "default", answer: "denied" });
  await page.goto("/");
  await page.getByRole("button", { name: "Turn on alerts" }).click();
  await expect(page.getByText(/^Alerts are off\. Open/)).toBeVisible();
  await expect(page.getByText("Via Zamboni 12")).toBeVisible();
});

test("does not stop at alerts that cannot be turned on", async ({ page }) => {
  const server = await start(page, { permission: "default" });
  server.fails = "alerts";
  await page.goto("/");
  await expect(
    page.getByText("The alerts could not be turned on.")
  ).toBeVisible();
  await page.getByRole("button", { name: "Go on without alerts" }).click();
  await expect(page.getByText("Via Zamboni 12")).toBeVisible();
});

test("signs in with Google", async ({ page }) => {
  await start(page, { signedIn: false });
  await page.goto("/");
  const asked = page.waitForRequest(/auth\/v1\/authorize/);
  await page.getByRole("button", { name: "Continue with Google" }).click();
  const url = new URL((await asked).url());
  expect(url.searchParams.get("provider")).toBe("google");
  expect(url.searchParams.get("redirect_to")).toBe("http://localhost:4180/");
  expect(url.searchParams.get("code_challenge")).toBeTruthy();
});

test("another Google account sees nothing", async ({ page }) => {
  const server = await start(page);
  server.fails = "refused";
  await page.goto("/");
  await expect(page.getByRole("heading")).toHaveText("No access");
  await expect(page.getByText("owner@example.com")).toBeVisible();
  await page.getByRole("button", { name: "Use another account" }).click();
  await expect(
    page.getByRole("button", { name: "Continue with Google" })
  ).toBeVisible();
});

test("a failed sign-in says so", async ({ page }) => {
  await start(page, { signedIn: false });
  await page.goto("/?error=server_error&error_description=x");
  await expect(page.getByText("The sign-in did not work.")).toBeVisible();
});

test("keeps the last places without internet", async ({ page }) => {
  const server = await start(page);
  await page.goto("/");
  await expect(page.getByText("Via Zamboni 12")).toBeVisible();
  server.fails = "offline";
  await page.getByRole("button", { name: "OK, I saw it" }).click();
  await expect(page.getByText("No connection. Press OK again.")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText(/what the phone knew last/)).toBeVisible();
  await expect(page.getByText("Via Zamboni 12")).toBeVisible();
  server.fails = "nothing";
  await page.getByRole("button", { name: "OK, I saw it" }).click();
  await expect(page.getByText(/what the phone knew last/)).toBeHidden();
});

test("signing out ends the alerts of this phone", async ({ page }) => {
  const server = await start(page);
  await page.goto("/");
  await expect.poll(() => names(server)).toContain("phone_subscribe");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(
    page.getByRole("button", { name: "Continue with Google" })
  ).toBeVisible();
  expect(names(server)).toContain("phone_unsubscribe");
});

test("an iPhone goes to the home screen first", async ({ browser }) => {
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
  });
  const page = await context.newPage();
  await start(page);
  await page.goto("http://localhost:4180/");
  await expect(page.getByText("Add to Home Screen")).toBeVisible();
  await context.close();
});

test("does not run what a place name says, and never scrolls sideways", async ({
  page,
}) => {
  const server = await start(page);
  const name = `<img src=x onerror="window.hacked=1">${"Long".repeat(20)}`;
  server.day.places = [place(name), place(`${name}2`, { isNew: true })];
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name })).toHaveCount(2);
  expect(await page.evaluate("window.hacked")).toBeUndefined();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
});

/** Hands a message to the service worker, as the push service of a browser does. */
async function pushService(context: BrowserContext, page: Page) {
  const devtools = await context.newCDPSession(page);
  const found = new Promise<string>((resolve) =>
    devtools.on("ServiceWorker.workerRegistrationUpdated", (event) => {
      const [first] = event.registrations;
      if (first) resolve(first.registrationId);
    })
  );
  await devtools.send("ServiceWorker.enable");
  const registrationId = await found;
  return (data: string) =>
    devtools.send("ServiceWorker.deliverPushMessage", {
      origin: "http://localhost:4180",
      registrationId,
      data,
    });
}

test("a push shows a notification and refreshes the open page", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["notifications"]);
  const server = await start(page);
  await page.goto("/");
  await expect(page.getByText("Via Zamboni 12")).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  server.day.places.push(place("Via Saragozza 55", { isNew: true }));
  const push = await pushService(context, page);
  await push(
    JSON.stringify({
      title: "🔴 New check-in today",
      body: "Via Saragozza 55: guests come at 15:00.",
      tag: "j1",
      unseen: 2,
    })
  );
  await expect(page.getByText("Via Saragozza 55")).toBeVisible();
  const shown = () =>
    page.evaluate(async () => {
      const worker = await navigator.serviceWorker.ready;
      const all = await worker.getNotifications();
      return all.map((n) => [n.title, n.body, new URL(n.icon).pathname]);
    });
  await expect
    .poll(shown)
    .toEqual([
      [
        "🔴 New check-in today",
        "Via Saragozza 55: guests come at 15:00.",
        "/icon-192.png",
      ],
    ]);
  // Whatever arrives: something must be shown.
  await push("not json");
  await expect.poll(async () => (await shown()).length).toBe(2);
});

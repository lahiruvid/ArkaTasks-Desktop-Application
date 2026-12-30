import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import type { Day, Login, Place } from "../src/day";

const SUPABASE = "https://project.example.test";
const PUBLIC_KEY =
  "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";

const CODE = "11111111-2222-4333-8444-555555555555";
/** Where a sign-in ends that began at this address */
function afterGoogle(address: string): string {
  const back = new URL(
    new URL(address).searchParams.get("redirect_to") ?? "about:blank"
  );
  back.searchParams.set("code", CODE);
  return back.href;
}

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

const italyDay = (offset = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(
    new Date(Date.now() + offset * 86_400_000)
  );

const place = (name: string, extra: Partial<Place> = {}): Place => ({
  key: `demo-hotel/${name}`,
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
  alertId: null,
  ...extra,
});

const login = (extra: Partial<Login> = {}): Login => ({
  id: 1,
  hotelId: "demo-hotel",
  hotel: "Hotel Demo",
  username: "mario",
  problem: null,
  detail: null,
  since: null,
  isStopped: false,
  readAt: new Date().toISOString(),
  ...extra,
});

const plan = (): Day => ({
  day: italyDay(),
  logins: [login()],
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
    place("Via Santo Stefano 8", { alertId: 5, singleBeds: 0, guests: 4 }),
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
  /** What the function answers when a login is saved */
  saved: Record<string, unknown>;
  calls: { name: string; args: Record<string, unknown> }[];
  /** Every address that was opened */
  addresses: string[];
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
  const server: Server = {
    day: plan(),
    fails: "nothing",
    saved: { problem: null, checkOuts: 4 },
    calls: [],
    addresses: [],
  };
  page.on("request", (request) => server.addresses.push(request.url()));
  page.on("console", (m) => console.log("CONSOLE", m.type(), m.text()));
  page.on("requestfailed", (r) =>
    console.log("FAILED", r.method(), r.url(), r.failure()?.errorText)
  );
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
    console.log("ROUTE", route.request().method(), url.pathname, route.request().postData());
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
        if (p.alertId === args.p_alert) p.alertId = null;
      return route.fulfill({ status: 204, headers });
    }
    if (name === "phone_login_remove") {
      server.day.logins = server.day.logins.filter(
        (l) => l.id !== args.p_login
      );
      return route.fulfill({ status: 204, headers });
    }
    if (name === "phone" && args.action === "save-login")
      return reply(200, server.saved);
    if (name === "phone")
      return server.fails === "alerts"
        ? reply(500, { error: "x" })
        : reply(200, { publicKey: PUBLIC_KEY, result: "sent" });
    if (name === "token") return reply(200, session());
    if (name === "authorize")
      return route.fulfill({
        status: 302,
        headers: { Location: afterGoogle(url.href) },
      });
    return route.fulfill({ status: 204, headers });
  });
  await page.addInitScript(
    ([saved, first, next]) => {
      if (saved && !localStorage.getItem("fake")) {
        localStorage.setItem("fake", "1");
        localStorage.setItem("arkatasks-phone", saved);
      }
      const w = window as unknown as Record<string, unknown>;
      navigator.setAppBadge = (n) => {
        w.badge = n;
        return Promise.resolve();
      };
      navigator.clearAppBadge = () => {
        w.badge = 0;
        return Promise.resolve();
      };
      // The browser of the @iphone tests has no alerts.
      if (!("Notification" in window && "PushManager" in window)) return;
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

test(
  "shows today's places: the new check-in in red on top",
  { tag: "@iphone" },
  async ({ page }) => {
    const server = await start(page);
    await page.goto("/");
    await expect(page.getByText(/^Updated \d\d:\d\d$/)).toBeVisible();
    const red = page.getByRole("list", { name: "New check-ins" });
    await expect(red).toContainText("Via Santo Stefano 8");
    await expect(red).toContainText("In 15:00");
    await expect(red).toContainText("4 guests");
    await expect(card(page, "Via Zamboni 12")).toContainText(
      "Same-day check-in"
    );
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
      args: { p_alert: 5 },
    });
  }
);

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
    name: "phone",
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
  const server = await start(page, { signedIn: false });
  await page.goto("/");
  const asked = page.waitForRequest(/auth\/v1\/authorize/);
  await page.getByRole("button", { name: "Continue with Google" }).click();
  const url = new URL((await asked).url());
  expect(url.searchParams.get("provider")).toBe("google");
  expect(url.searchParams.get("redirect_to")).toBe("http://localhost:4180/");
  expect(url.searchParams.get("code_challenge")).toBeTruthy();
  await expect(page.getByText("Via Zamboni 12")).toBeVisible();
  expect(server.calls.find((c) => c.name === "token")?.args.auth_code).toBe(
    CODE
  );
  // The old sign-in is no failure after signing out.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(
    page.getByRole("button", { name: "Continue with Google" })
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

/** An iPhone: the app on the home screen, and the window that it opens for Google. The two have
 * nothing in common. */
async function iPhone(browser: Browser) {
  const open = async (isApp: boolean) => {
    const context = await browser.newContext({ userAgent: IPHONE });
    if (browser.browserType().name() === "chromium")
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await context.newPage();
    const server = await start(page, { signedIn: false });
    if (isApp)
      await page.addInitScript(() =>
        Object.defineProperty(navigator, "standalone", { value: true })
      );
    return { page, server };
  };
  const [app, sheet] = [await open(true), await open(false)];
  let opened = Promise.resolve<unknown>(null);
  await app.page.route(/auth\/v1\/authorize/, (route) => {
    opened = sheet.page.goto(afterGoogle(route.request().url()));
    return route.abort("aborted");
  });
  return { app, sheet: sheet.page, isOpen: () => opened };
}

test("an iPhone opens Google in a window of its own: the code goes along by hand", async ({
  browser,
}) => {
  const { app, sheet, isOpen } = await iPhone(browser);
  await app.page.goto("http://localhost:4180/");
  await expect(
    app.page.getByRole("button", { name: "Paste the code" })
  ).toHaveCount(0);
  await press(app.page, "Continue with Google");
  await expect(
    app.page.getByRole("button", { name: "Paste the code" })
  ).toBeVisible();
  await isOpen();
  await expect(sheet.getByRole("heading")).toHaveText("Almost done");
  await expect(sheet.getByText(CODE)).toBeVisible();
  await press(sheet, "Copy the code");
  await expect(
    sheet.getByRole("button", { name: "Copied. Close this window" })
  ).toBeVisible();
  const copied = await sheet.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(CODE);

  const paste = async (text: string) => {
    await app.page.bringToFront();
    await app.page.evaluate((t) => navigator.clipboard.writeText(t), text);
    await press(app.page, "Paste the code");
  };
  await paste("something else");
  await expect(app.page.getByRole("alert")).toContainText(
    "This is not the code."
  );
  expect(names(app.server)).not.toContain("token");
  await paste(` ${copied}\n`);
  await expect(app.page.getByText("Via Zamboni 12")).toBeVisible();
  const { args } = app.server.calls.find((c) => c.name === "token") ?? {};
  expect(args?.auth_code).toBe(CODE);
  expect(String(args?.code_verifier).length).toBeGreaterThan(40);
});

test(
  "the code can be pasted into a field when the button may not read it",
  { tag: "@iphone" },
  async ({ browser }) => {
    const { app, isOpen } = await iPhone(browser);
    await app.page.addInitScript(() => {
      navigator.clipboard.readText = () => Promise.reject(new Error("no"));
    });
    await app.page.goto("http://localhost:4180/");
    await press(app.page, "Continue with Google");
    await isOpen();
    await press(app.page, "Paste the code");
    await app.page.getByLabel(/^Hold your finger/).fill(CODE);
    await expect(app.page.getByText("Via Zamboni 12")).toBeVisible();
  }
);

test("a code that is too old: from the start again", async ({ browser }) => {
  const { app, isOpen } = await iPhone(browser);
  await app.page.route(/auth\/v1\/token/, (route) =>
    route.fulfill({
      status: 400,
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { code: 400, error_code: "flow_state_expired", msg: "x" },
    })
  );
  await app.page.goto("http://localhost:4180/");
  await press(app.page, "Continue with Google");
  await isOpen();
  await app.page.evaluate((t) => navigator.clipboard.writeText(t), CODE);
  await press(app.page, "Paste the code");
  await expect(app.page.getByRole("alert")).toHaveText(
    "This code does not work. Press Continue with Google again."
  );
  await press(app.page, "Continue with Google");
  await expect(app.page.getByRole("alert")).toHaveCount(0);
});

test(
  "Google says no in the window of an iPhone",
  { tag: "@iphone" },
  async ({ browser }) => {
    const { sheet } = await iPhone(browser);
    await sheet.goto("http://localhost:4180/?error=access_denied");
    await expect(sheet.getByRole("heading")).toHaveText("That did not work");
    await expect(sheet.getByText(/^Close this window/)).toBeVisible();
  }
);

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

test("a failed sign-in says so", { tag: "@iphone" }, async ({ page }) => {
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
  const context = await browser.newContext({ userAgent: IPHONE });
  const page = await context.newPage();
  await start(page);
  await page.goto("http://localhost:4180/");
  await expect(page.getByText("Add to Home Screen")).toBeVisible();
  await context.close();
});

test(
  "does not run what a place name says, and never scrolls sideways",
  { tag: "@iphone" },
  async ({ page }) => {
    const server = await start(page);
    const name = `<img src=x onerror="window.hacked=1">${"Long".repeat(20)}`;
    server.day.places = [place(name), place(`${name}2`, { alertId: 1 })];
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name })).toHaveCount(2);
    expect(await page.evaluate("window.hacked")).toBeUndefined();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  }
);

test("a day that nobody planned has no word about cleaners and beds", async ({
  page,
}) => {
  const server = await start(page);
  server.day.places = [
    place("Room 99", { cleaners: [], singleBeds: 0, doubleBeds: 0 }),
  ];
  await page.goto("/");
  await expect(card(page, "Room 99")).toContainText("3 guests");
  await expect(card(page, "Room 99")).not.toContainText("No cleaner yet");
  await expect(card(page, "Room 99")).not.toContainText("single");
});

const field = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true });
const press = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();

test(
  "adds the first login, and the password stays nowhere",
  { tag: "@iphone" },
  async ({ page }) => {
    const server = await start(page);
    server.day = { ...server.day, logins: [], places: [] };
    await page.goto("/");
    await expect(page.getByText("Not updated yet")).toBeVisible();
    await press(page, "Add a login");
    await field(page, "Krossbooking address").fill(
      "demo-hotel.krossbooking.com"
    );
    await field(page, "Username").fill("mario");
    await field(page, "Password").fill("secret word");
    await expect(field(page, "Password")).toHaveAttribute("type", "password");
    await field(page, "Show the password").check();
    await expect(field(page, "Password")).toHaveAttribute("type", "text");
    await expect(field(page, "Password")).toHaveValue("secret word");
    expect(await page.content()).not.toContain("secret");

    server.saved = { problem: "login", detail: "login: HTTP 404" };
    await press(page, "Test and save");
    await expect(page.getByRole("alert")).toHaveText(
      /username or the password is wrong/
    );
    server.saved = { problem: "changed", detail: "login: HTTP 400" };
    await press(page, "Test and save");
    await expect(page.getByRole("alert")).toHaveText(
      /tell your developer: login: HTTP 400$/
    );
    server.saved = { problem: "refused", detail: "login: it asks for a code" };
    await press(page, "Test and save");
    await expect(page.getByRole("alert")).toHaveText(
      /log in there yourself.*For your developer: login: it asks for a code$/
    );

    server.saved = { problem: null, checkOuts: 1 };
    server.day.logins = [login()];
    await press(page, "Test and save");
    await expect(page.getByRole("status")).toHaveText(
      "The login works: 1 check-out today."
    );
    await expect(page.getByText(/^Works\. Read at \d\d:\d\d\.$/)).toBeVisible();
    await expect(field(page, "Password")).toHaveCount(0);
    expect(server.calls.at(-2)).toEqual({
      name: "phone",
      args: {
        action: "save-login",
        address: "demo-hotel.krossbooking.com",
        username: "mario",
        password: "secret word",
      },
    });
    expect(server.addresses.join()).not.toContain("secret");
    expect(
      await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    ).not.toContain("secret");
    await press(page, "Today");
    await expect(page.getByText(/^Updated \d\d:\d\d$/)).toBeVisible();
  }
);

test("a password that does not work any more is typed again", async ({
  page,
}) => {
  const server = await start(page);
  const broken = { problem: "refused", isStopped: true } as const;
  server.day.logins = [login(broken), login({ id: 2, hotel: "Hotel Two" })];
  await page.goto("/");
  await expect(page.getByRole("status")).toContainText(
    "No alerts from Hotel Demo. Krossbooking does not accept this login now."
  );
  server.day.logins[0] = login({ problem: "login", isStopped: true });
  await page.reload();
  await expect(page.getByRole("status")).toContainText(
    "No alerts from Hotel Demo. The password does not work."
  );
  await press(page, "Type the new password");
  const first = page.getByRole("listitem").filter({ hasText: "Hotel Demo" });
  await expect(first).toContainText("demo-hotel.krossbooking.com");
  await field(page, "New password").fill("new word");
  server.day.logins[0] = login();
  await press(page, "Test and save");
  await expect(page.getByRole("status")).toHaveText(
    "Hotel Demo works: 4 check-outs today."
  );
  await expect(first).toContainText("Works.");
  expect(server.calls.at(-2)?.args).toEqual({
    action: "save-login",
    address: "demo-hotel",
    username: "mario",
    password: "new word",
  });
});

test("removes a login after a question", async ({ page }) => {
  const server = await start(page);
  await page.goto("/#logins");
  await press(page, "Remove");
  await expect(page.getByText(/no more alerts from Hotel Demo/)).toBeVisible();
  await press(page, "Keep");
  expect(names(server)).not.toContain("phone_login_remove");
  await press(page, "Remove");
  await press(page, "Remove");
  await expect(page.getByRole("status")).toHaveText("Hotel Demo is removed.");
  await expect(page.getByRole("listitem")).toHaveCount(0);
});

test(
  "the way back of the phone closes the logins",
  { tag: "@iphone" },
  async ({ page }) => {
    await start(page);
    await page.goto("/");
    await press(page, "Krossbooking logins");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Krossbooking logins"
    );
    await page.setViewportSize({ width: 320, height: 640 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
    await page.goBack();
    await expect(page.getByText("Via Zamboni 12")).toBeVisible();
  }
);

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
  server.day.places.push(place("Via Saragozza 55", { alertId: 6 }));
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
  const shown = async () => {
    // Chromium loses a notification when somebody asks for it while it appears.
    await page.waitForTimeout(500);
    return page.evaluate(async () => {
      const worker = await navigator.serviceWorker.ready;
      const all = await worker.getNotifications();
      return all.map((n) => [n.title, n.body, new URL(n.icon).pathname]);
    });
  };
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

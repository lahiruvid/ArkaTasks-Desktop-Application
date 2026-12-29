/** The whole way from Krossbooking to the owner's phone. The tests are one story. */

import { expect, test, type Page } from "@playwright/test";
import { PLACE } from "./krossbooking";
import { Stack, type Message } from "./stack";

const stack = new Stack();
const { krossbooking, phone } = stack;
const FIRST_PASSWORD = krossbooking.password;
const NEXT_PASSWORD = "second Passw0rd!";

/** DD/MM/YYYY in Italy, as Krossbooking writes a day. 0 is today. */
const dayText = (offset = 0) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome" }).format(
    Date.now() + offset * 86_400_000
  );

let page: Page;
test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  await stack.start();
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    proxy: {
      server: `http://127.0.0.1:${stack.web.proxyPort}`,
      bypass: "localhost",
    },
  });
  await context.grantPermissions(["notifications"]);
  page = await context.newPage();
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy"))
      throw new Error(message.text());
  });
  // The push service of a browser cannot be reached from a test. So the browser gets the
  // address of a phone that this test can read.
  await page.addInitScript(
    (keys) => {
      let permission = (localStorage.getItem("asked") ??
        "default") as NotificationPermission;
      let subscription: PushSubscription | null = null;
      Object.defineProperty(Notification, "permission", {
        get: () => permission,
      });
      Notification.requestPermission = () => {
        permission = "granted";
        localStorage.setItem("asked", permission);
        return Promise.resolve(permission);
      };
      PushManager.prototype.getSubscription = () =>
        Promise.resolve(subscription);
      PushManager.prototype.subscribe = (options) => {
        subscription = {
          endpoint: keys.endpoint,
          options,
          toJSON: () => ({ endpoint: keys.endpoint, keys }),
          unsubscribe: () => Promise.resolve(true),
        } as unknown as PushSubscription;
        return Promise.resolve(subscription);
      };
    },
    { endpoint: phone.endpoint, p256dh: phone.p256dh, auth: phone.auth }
  );
});
test.afterAll(() => stack.stop());

const press = (name: string) =>
  page.getByRole("button", { name, exact: true }).click();
const titles = (messages: Message[]) => messages.map((m) => m.title);
const newCheckIn = (time: string) =>
  `🔴 New check-in today | ${PLACE}: guests come at ${time}.`;

/** Gives the phone's message to the service worker, as Apple does. */
async function deliver(message: Message | undefined) {
  const devtools = await page.context().newCDPSession(page);
  const registration = new Promise<string>((resolve) =>
    devtools.on("ServiceWorker.workerRegistrationUpdated", (event) => {
      const [first] = event.registrations;
      if (first) resolve(first.registrationId);
    })
  );
  await devtools.send("ServiceWorker.enable");
  await devtools.send("ServiceWorker.deliverPushMessage", {
    origin: "http://localhost:4181",
    registrationId: await registration,
    data: JSON.stringify(message),
  });
  await devtools.detach();
}

test("the owner signs in and turns the alerts on", async () => {
  stack.setClock("08:50");
  await page.goto("/");
  await press("Continue with Google");
  await press("Turn on alerts");
  await expect(page.getByText("Add your Krossbooking login.")).toBeVisible();
  expect(titles(phone.messages)).toEqual(["Alerts are on"]);
});

test("he types the Krossbooking login, and it is really tried", async () => {
  await press("Add a login");
  await page
    .getByLabel("Krossbooking address")
    .fill("Demo-Hotel.krossbooking.com");
  await page.getByLabel("Username").fill("mario");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("wrong Passw0rd!");
  await press("Test and save");
  await expect(page.getByRole("alert")).toContainText("password is wrong");
  await password.fill(FIRST_PASSWORD);
  await press("Test and save");
  await expect(page.getByRole("status")).toHaveText(
    "The login works: 4 check-outs today."
  );
  await press("Today");
  await expect(page.getByText("Updated 08:50")).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({ hasText: PLACE })
  ).toContainText("No next guests yet");
  await expect(page.getByText("No cleaner yet")).toHaveCount(0);
});

test("nothing new: no message, and no second login", async () => {
  expect(await stack.tick("09:00")).toEqual([]);
  expect(await stack.tick("09:15")).toEqual([]);
  // The wrong one and the right one.
  expect(krossbooking.logins).toBe(2);
});

test("a check-in is added: the phone tells it once, and the page is red", async () => {
  krossbooking.checkIns.set(dayText(), "15:00");
  expect(await stack.tick("09:30")).toEqual([newCheckIn("15:00")]);
  await deliver(phone.messages.at(-1));
  const red = page.getByRole("list", { name: "New check-ins" });
  await expect(red).toContainText(PLACE);
  await expect(red).toContainText("In 15:00");
  await expect(red).toContainText("3 guests");
  await expect(page.getByText("Updated 09:30")).toBeVisible();
  const shown = await page.evaluate(async () => {
    const worker = await navigator.serviceWorker.ready;
    return (await worker.getNotifications()).map((n) => n.title);
  });
  expect(shown).toEqual(["🔴 New check-in today"]);

  expect(await stack.tick("09:45")).toEqual([]);
  await press("OK, I saw it");
  await expect(red).toBeHidden();
  expect(await stack.tick("10:00")).toEqual([]);
});

test("the owner's own names, beds and cleaners are on the page", async () => {
  stack.database.sql(`
    UPDATE public.app_state SET payload = jsonb_build_object(
      'employees', '[{"id": "e1", "name": "Giulia Example", "color_code": "#0d9488"}]'::jsonb,
      'properties', '[{"id": "p1", "name": "My name for it", "single_beds": 1, "double_beds": 2,
        "external_hotel": "demo-hotel", "external_room_id": "13"}]'::jsonb,
      'jobs', jsonb_build_array(jsonb_build_object('id', 'j1', 'property_id', 'p1', 'status', 'pending',
        'place_name', 'My name for it', 'date', app_private.italy_today(), 'single_beds', 1, 'double_beds', 2,
        'job_assignments', '[{"employee_id": "e1"}]'::jsonb))) WHERE id = 'main'`);
  await page.reload();
  const card = page.getByRole("listitem").filter({ hasText: "My name for it" });
  await expect(card).toContainText("Giulia Example");
  await expect(card).toContainText("Same-day check-in");
  // Now it is a day that he planned.
  await expect(page.getByText("No cleaner yet")).toHaveCount(3);
});

test("the password is changed at Krossbooking: told, and typed again", async () => {
  krossbooking.password = NEXT_PASSWORD;
  krossbooking.endSessions();
  const { logins } = krossbooking;
  expect(await stack.tick("10:15")).toEqual([]);
  expect(await stack.tick("10:30")).toEqual([
    "🔴 No alerts from demo-hotel | The password does not work. Open ArkaTasks and type it again.",
  ]);
  expect(await stack.tick("10:45")).toEqual([]);
  expect(krossbooking.logins).toBe(logins + 2);

  // A check-in in the meantime is not lost.
  krossbooking.checkIns.delete(dayText());
  krossbooking.checkIns.set(dayText(), "16:30");
  await page.reload();
  await press("Type the new password");
  await page.getByLabel("New password").fill(NEXT_PASSWORD);
  await press("Test and save");
  await expect(page.getByRole("status")).toHaveText(
    "demo-hotel works: 4 check-outs today."
  );
  expect(await stack.tick("11:00")).toEqual([]);
});

test("Krossbooking refuses the server: told, and left alone until the next morning", async () => {
  krossbooking.isClosed = true;
  expect(await stack.tick("11:15")).toEqual([]);
  expect(await stack.tick("11:30")).toEqual([
    "🔴 No alerts from demo-hotel | Krossbooking does not let ArkaTasks in. It tries again tomorrow at 8:00.",
  ]);
  krossbooking.isClosed = false;
  const pages = krossbooking.pages.length;
  expect(await stack.tick("11:45")).toEqual([]);
  expect(krossbooking.pages.length).toBe(pages);
  // The owner does not have to wait: he can type the login again.
  await page.goto("/#logins");
  await page.reload();
  await press("New password");
  await page.getByLabel("New password").fill(NEXT_PASSWORD);
  await press("Test and save");
  await expect(page.getByText("Works. Read at 11:45.")).toBeVisible();
});

test("the night: what is added after the last check is told at 8:00", async () => {
  expect(await stack.tick("17:00")).toEqual([]);
  expect(krossbooking.pages.slice(-2)).toEqual([dayText(), dayText(1)]);
  expect(await stack.tick("19:00")).toEqual([]);
  const { calls } = stack;
  expect(await stack.tick("19:15")).toEqual([]);
  expect(await stack.tick("07:45", 1)).toEqual([]);
  expect(stack.calls).toBe(calls);
  krossbooking.checkIns.set(dayText(1), "14:00");
  expect(await stack.tick("08:00", 1)).toEqual([
    "🔴 New check-in today | My name for it: guests come at 14:00.",
  ]);
});

test("a stranger gets nothing and starts nothing", async () => {
  const web = `http://127.0.0.1:${stack.web.gatewayPort}`;
  const post = async (
    path: string,
    headers: Record<string, string> = {},
    body = {}
  ) => {
    const response = await fetch(`${web}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return [response.status, await response.text()];
  };
  const { logins } = krossbooking;
  const pages = krossbooking.pages.length;
  expect(await post("/functions/v1/phone-check")).toEqual([204, ""]);
  expect(krossbooking.pages.length).toBe(pages);
  const [status] = await post(
    "/functions/v1/phone",
    {},
    {
      action: "save-login",
      address: "demo-hotel",
      username: "mario",
      password: "x",
    }
  );
  expect(status).toBe(403);
  for (const name of ["phone_day", "phone_check_begin", "phone_news_take"]) {
    const args = name === "phone_day" ? {} : { p_token: "x".repeat(43) };
    expect((await post(`/rest/v1/rpc/${name}`, {}, args))[0]).toBe(401);
  }
  expect(krossbooking.logins).toBe(logins);
});

test("another Google account sees nothing", async () => {
  await page.goto("/");
  await press("Sign out");
  stack.google.email = "stranger@example.com";
  await press("Continue with Google");
  await expect(page.getByRole("heading")).toHaveText("No access");
  expect(
    stack.database.sql("SELECT count(*) FROM app_private.phone_subscriptions")
  ).toBe("0");
});

test("no secret is anywhere where it can be read", () => {
  const everything = [stack.database.dump(), stack.log].join("\n");
  expect(everything).toContain("demo-hotel");
  const { PHONE_SEAL_KEY, PHONE_CHECK_TOKEN, VAPID_PRIVATE_KEY } =
    stack.secrets;
  for (const secret of [
    FIRST_PASSWORD,
    NEXT_PASSWORD,
    "wrong Passw0rd!",
    "kb_session",
    PHONE_SEAL_KEY,
    PHONE_CHECK_TOKEN,
    VAPID_PRIVATE_KEY,
  ])
    expect(everything.includes(secret), secret).toBe(false);
});

test("the timer of the database runs its two jobs", async () => {
  const { database } = stack;
  expect(
    database
      .sql("SELECT jobname || ' ' || schedule FROM cron.job ORDER BY jobname")
      .split("\n")
  ).toEqual([
    "arkatasks-phone-check */15 6-18 * * *",
    "arkatasks-phone-clean-up 30 2 * * *",
  ]);
  // Every second, so that nobody has to wait.
  database.sql(
    "SELECT cron.alter_job(jobid, schedule := '1 seconds') FROM cron.job"
  );
  await expect
    .poll(
      () =>
        database.sql(
          "SELECT string_agg(DISTINCT status, ' ') FROM cron.job_run_details WHERE end_time IS NOT NULL"
        ),
      { timeout: 20_000 }
    )
    .toBe("succeeded");
});

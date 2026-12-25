import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  addKrossbookingPlace,
  day,
  expectNoSidewaysScroll,
  useFakeCloud,
} from "./support/fake-cloud";
import { manyPlaces } from "./support/many-places";

const section = (page: Page, title: "Assigned" | "No cleaner yet") =>
  page.getByRole("region", { name: new RegExp(`^${title}`) });

const totals = (page: Page) => page.getByRole("region", { name: /^Totals/ });

/** Money first, then: places to clean, cleaners, beds, still to clean. */
const figures = async (page: Page) =>
  (await totals(page).locator("dt + dd").allTextContents()).map((t) =>
    t.replace(/\s/g, " ")
  );

const card = (page: Page, place: string) =>
  page.getByRole("main").getByRole("listitem", { name: place, exact: true });

const dayButton = (page: Page, name: "Today" | "Tomorrow") =>
  page.getByRole("button", { name: new RegExp(`^${name}`) });
const showTomorrow = (page: Page) => dayButton(page, "Tomorrow").click();
/** The dashboard opens on tomorrow. */
const openToday = async (page: Page) => {
  await page.goto("/");
  await dayButton(page, "Today").click();
};

test("the bar shows the money, places, cleaners and beds of the day", async ({
  page,
}) => {
  await useFakeCloud(page);
  await openToday(page);
  await expect
    .poll(() => figures(page))
    .toEqual(["180 €", "90 €", "90 €", "3", "3", "9", "2"]);
  await expect(totals(page)).toContainText("of 4 places");
  await expect(totals(page)).toContainText("3 single, 6 double");
  await expect(totals(page).getByRole("progressbar")).toHaveAttribute(
    "aria-valuetext",
    "1 of 3 cleaned"
  );
  await showTomorrow(page);
  await expect
    .poll(() => figures(page))
    .toEqual(["60 €", "30 €", "30 €", "1", "1", "3", "1"]);
  await expect(totals(page)).toContainText("You earn tomorrow");
  await expectNoSidewaysScroll(page);
});

test("assigned places come first, cleaned ones last, then the places without a cleaner", async ({
  page,
}) => {
  await useFakeCloud(page);
  await openToday(page);
  await expect(
    section(page, "Assigned").getByRole("heading", { level: 3 })
  ).toHaveText([
    "Casa Aurora",
    "Corte Verde Apartment with a long name",
    "Belvedere Loft",
  ]);
  await expect(
    section(page, "No cleaner yet").getByRole("heading", { level: 3 })
  ).toHaveText(["Duomo Studio"]);
  await expect(card(page, "Casa Aurora")).toContainText("Not cleaned yet");
  await expect(card(page, "Casa Aurora")).toContainText("Keys with reception");
  await expect(card(page, "Casa Aurora")).toContainText("Owner One");
  await expect(card(page, "Casa Aurora").getByText("1 single")).toBeVisible();
  await expect(card(page, "Casa Aurora").getByText("2 double")).toBeVisible();
  await expect(card(page, "Belvedere Loft")).toContainText("Cleaned");
  await expect(card(page, "Belvedere Loft")).toContainText(/Bruno, ?Carla/);
  const top = (await section(page, "Assigned").boundingBox())!;
  const below = (await section(page, "No cleaner yet").boundingBox())!;
  expect(below.y).toBeGreaterThanOrEqual(top.y + top.height);
  await page.getByRole("button", { name: "1 place has no cleaner" }).click();
  await expect(card(page, "Duomo Studio")).toBeInViewport();
});

test("Krossbooking places come first and have a label", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  addKrossbookingPlace(cloud, "101", "Suite Uno");
  addKrossbookingPlace(cloud, "102", "Suite Due");
  const jobs = cloud.appState?.payload.jobs as {
    krossbooking: { check_in_date: string };
  }[];
  jobs[jobs.length - 1].krossbooking.check_in_date = day(2);
  await openToday(page);
  await expect(card(page, "Suite Uno")).toContainText("Same-day check-in");
  await expect(card(page, "Suite Due")).toContainText("Krossbooking");
  await expect(card(page, "Duomo Studio")).not.toContainText("Krossbooking");
  await expect(
    section(page, "No cleaner yet").getByRole("heading", { level: 3 })
  ).toHaveText(["Suite Uno", "Suite Due", "Duomo Studio"]);
});

test("assign on the dashboard: the place moves up, the totals change, undo puts it back", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  const savedJob = () =>
    (
      (cloud.appState?.payload.jobs ?? []) as {
        property_id: string;
        date: string;
        status: string;
        job_assignments: { employee_id: string }[];
      }[]
    ).find((j) => j.property_id === "p_duomo" && j.date === day(0));
  await openToday(page);
  await page
    .getByRole("button", { name: "Assign a cleaner to Duomo Studio" })
    .click();
  const list = page.getByRole("dialog", { name: "Who cleans Duomo Studio?" });
  await expect(
    list.getByRole("button", { name: "Choose a cleaner" })
  ).toBeDisabled();
  await expect(list.getByText("2 places")).toBeVisible();
  await list.getByRole("checkbox", { name: "Anna Example" }).click();
  await expect(list.getByRole("button", { name: "Assign Anna" })).toBeEnabled();
  await list.getByRole("checkbox", { name: "Bruno Example" }).click();
  await list.getByRole("button", { name: "Assign 2 cleaners" }).click();

  await expect(
    section(page, "Assigned").getByRole("heading", { level: 3 }).first()
  ).toHaveText("Duomo Studio");
  await expect(card(page, "Duomo Studio")).toContainText("Just assigned");
  await expect(card(page, "Duomo Studio")).toContainText(/Anna, ?Bruno/);
  await expect(section(page, "No cleaner yet")).toHaveCount(0);
  await expect
    .poll(() => figures(page))
    .toEqual(["240 €", "120 €", "120 €", "4", "3", "12", "3"]);
  await expect
    .poll(() => savedJob()?.job_assignments.map((a) => a.employee_id))
    .toEqual(["e_anna", "e_bruno"]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(
    section(page, "No cleaner yet").getByRole("heading", { level: 3 })
  ).toHaveText(["Duomo Studio"]);
  await expect.poll(() => savedJob()?.status).toBe("cancelled");
  await expect
    .poll(() => figures(page))
    .toEqual(["180 €", "90 €", "90 €", "3", "3", "9", "2"]);
});

test("opens on tomorrow, like the Schedule, and shows any other date", async ({
  page,
}) => {
  await useFakeCloud(page);
  await page.goto("/");
  const date = page.getByLabel("Another date");
  await expect(dayButton(page, "Tomorrow")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(date).toHaveValue(day(1));
  await expect(card(page, "Casa Aurora")).toContainText("Bruno Example");

  // A past day with one job: to look at, not to change.
  await date.fill(day(-10));
  await expect(dayButton(page, "Tomorrow")).toHaveAttribute(
    "aria-pressed",
    "false"
  );
  await expect.poll(async () => (await figures(page))[3]).toBe("1");
  await expect(totals(page)).toContainText("You earn on ");
  await expect(card(page, "Duomo Studio")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Assign / })).toHaveCount(0);

  await date.fill(day(5));
  await expect(
    page.getByRole("button", { name: "Assign a cleaner to Casa Aurora" })
  ).toBeVisible();
  await page.getByRole("link", { name: "Edit schedule" }).click();
  await expect(page.getByLabel("Another date")).toHaveValue(day(5));

  await page.goto("/calendar/");
  await expect(page.getByLabel("Another date")).toHaveValue(day(1));
});

test("assigning tomorrow changes tomorrow only, and shows in the Schedule", async ({
  page,
}) => {
  await useFakeCloud(page);
  await page.goto("/");
  await page
    .getByRole("button", { name: "Assign a cleaner to Duomo Studio" })
    .click();
  await page.getByRole("checkbox", { name: "Carla Example" }).click();
  await page.getByRole("button", { name: "Assign Carla" }).click();
  await expect(page.getByText("Carla Example is assigned to")).toBeVisible();
  await page.getByRole("button", { name: /^Today/ }).click();
  await expect(card(page, "Duomo Studio")).toContainText("No cleaner yet");

  await showTomorrow(page);
  await page.getByRole("link", { name: "Edit schedule" }).click();
  await expect(page.getByLabel("Another date")).toHaveValue(day(1));
  await expect(page.getByText("2 of 4 places have cleaners")).toBeVisible();
});

test("a cleaner's tap counts as cleaned", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  cloud.tables.clean_outbox = [{ apartment_id: "p_aurora", date: day(0) }];
  await openToday(page);
  await expect(card(page, "Casa Aurora")).toContainText("Cleaned");
  await expect(totals(page)).toContainText("2 cleaned");
});

test("the dashboard still works when the taps cannot be read", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  cloud.missingTables.add("clean_outbox");
  await openToday(page);
  await expect(card(page, "Belvedere Loft")).toContainText("Cleaned");
  await expect(totals(page)).toContainText("1 cleaned");
});

/** The links that open a new window, with their text. */
async function watchWhatsApp(context: BrowserContext): Promise<URL[]> {
  const opened: URL[] = [];
  await context.route("https://wa.me/**", (route) => {
    opened.push(new URL(route.request().url()));
    return route.fulfill({ status: 200, body: "WhatsApp" });
  });
  return opened;
}

test("WhatsApp notify keeps one message per cleaner, places by name", async ({
  page,
  context,
}) => {
  await useFakeCloud(page);
  const opened = await watchWhatsApp(context);
  await openToday(page);
  await page.getByRole("button", { name: "WhatsApp cleaners" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Send all (2)" }).click();
  await expect(
    dialog.getByText("Opened 2. Skipped 1 (no phone).")
  ).toBeVisible();
  expect(opened.map((u) => u.pathname)).toEqual([
    "/390000000001",
    "/390000000002",
  ]);
  const anna = opened[0].searchParams.get("text") ?? "";
  expect(anna.indexOf("1. Casa Aurora")).toBeGreaterThan(0);
  expect(anna.indexOf("2. Corte Verde")).toBeGreaterThan(
    anna.indexOf("1. Casa Aurora")
  );
});

test("one list of the day goes to the company's numbers, not to the cleaners", async ({
  page,
  context,
}) => {
  const cloud = await useFakeCloud(page);
  addKrossbookingPlace(cloud, "101", "Suite Uno", {
    job_assignments: [
      { id: "a", employee_id: "e_anna", employee_name: "Anna Example" },
    ],
  });
  const payload = cloud.appState?.payload as Record<string, unknown>;
  payload.company_numbers = {
    list: [{ name: "Office", phone: "+39 000 000 0101" }],
    updated_at: "2026-01-02T08:00:00.000Z",
  };
  const opened = await watchWhatsApp(context);
  await openToday(page);
  await page.getByRole("button", { name: "WhatsApp cleaners" }).click();
  const dialog = page.getByRole("dialog");
  // The cleaner reads how many guests come next.
  await expect(
    dialog.getByText("Suite Uno (Owner One), 4 guests")
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "One list for the company" })
    .click();
  await expect(dialog).toContainText("Cleaners do not get it.");
  const numbers = dialog.getByRole("list", { name: "Numbers of the company" });
  await expect(numbers.getByRole("listitem")).toHaveText([
    /^You390000000099/,
    /^Office390000000101/,
  ]);
  await expect(dialog.getByRole("button", { name: /^Send/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Open chat with Office" }).click();
  await expect.poll(() => opened.length).toBe(1);
  expect(opened[0].pathname).toBe("/390000000101");
  const text = opened[0].searchParams.get("text") ?? "";
  expect(text).toContain("Example Cleaning: ");
  expect(text).toContain("4 places\n\n1. Belvedere Loft\n");
  expect(text).toContain("4. Suite Uno, 4 guests\n");
  expect(text).toContain("Team: Anna Example");
  // What a cleaner earns is not for everybody.
  expect(text).not.toContain("€");
});

test("a list that is too long for a link is copied, and the owner hears it", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: info.project.use.baseURL,
  });
  await useFakeCloud(page, { data: manyPlaces() });
  const opened = await watchWhatsApp(context);
  await openToday(page);
  await page.getByRole("button", { name: "WhatsApp cleaners" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "One list for the company" })
    .click();
  await expect(dialog).toContainText("too long for a WhatsApp link");
  await dialog.getByRole("button", { name: "Open chat with You" }).click();
  await expect(dialog.getByRole("status").first()).toContainText(
    "The message is copied"
  );
  await expect
    .poll(() => opened.map(String))
    .toEqual(["https://wa.me/390000000099"]);
  await page.bringToFront();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("72 places");
  expect(copied).toContain("72. ");
  expect(await dialog.getByLabel("The message").textContent()).toBe(copied);
  await expectNoSidewaysScroll(page);
});

test("without any number the list says where to add one", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  const { settings } = cloud.appState?.payload as {
    settings: { whatsapp: string | null };
  };
  settings.whatsapp = null;
  await openToday(page);
  await page.getByRole("button", { name: "WhatsApp cleaners" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "One list for the company" })
    .click();
  await dialog.getByRole("link", { name: /Add one in Settings/ }).click();
  await expect(page.getByLabel("Your WhatsApp number")).toBeVisible();
});

test("fits every window size without sideways scrolling", async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/");
  await expect(card(page, "Casa Aurora")).toBeVisible();
  for (let width = 380; width <= 1540; width += 40) {
    await page.setViewportSize({ width, height: 700 });
    await expectNoSidewaysScroll(page);
  }
});

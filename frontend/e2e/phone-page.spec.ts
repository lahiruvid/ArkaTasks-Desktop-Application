import { expect, test, type Page } from "@playwright/test";
import {
  addKrossbookingPlace,
  day,
  sampleData,
  useFakeCloud,
  type FakeCloud,
} from "./support/fake-cloud";
import { untilSynced, useFakeDesktop } from "./support/fake-desktop";

type Row = Record<string, unknown>;

const LINK = "https://phone.example.test";
const withLink = (): Row => {
  const data = sampleData();
  return {
    ...data,
    settings: { ...(data.settings as Row), owner_phone_link: LINK },
  };
};

const popUp = (page: Page) => page.getByRole("dialog");
const openQr = async (page: Page, project: string) => {
  if (project.startsWith("phone"))
    await page.getByRole("button", { name: "Open menu" }).click();
  await page
    .getByRole("button", { name: "Phone QR" })
    .filter({ visible: true })
    .click();
};

/** Today's list of one hotel with one room. */
const lists = (checkIn: Row | null) =>
  [0, 1].map((n) => ({
    day: day(n),
    rows: n
      ? []
      : [
          {
            id: "1",
            name: "Casa Prova",
            address: "Via Esempio 1",
            check_out: "10:00",
            check_in: checkIn,
            guests: 2,
            beds_type: "",
            beds: null,
            notes: "",
            room_id: "1",
            guests_leaving: 2,
            same_day: checkIn?.date === day(0),
            is_listed: true,
            next_known: true,
            unread: [],
          },
        ],
    skipped: 0,
    not_found: [],
    warnings: [],
  }));

const asked = (cloud: FakeCloud, path: string) =>
  cloud.requests.filter((r) => r.path.includes(path));

test("the owner saves the address once, then the menu shows the QR code", async ({
  page,
}, { project }) => {
  const cloud = await useFakeCloud(page);
  await useFakeDesktop(page);
  await page.goto("/");
  await openQr(page, project.name);
  const field = popUp(page).getByLabel("Address of the phone page");
  await field.fill("http://not-safe.example.test");
  await popUp(page).getByRole("button", { name: "Save address" }).click();
  await expect(popUp(page)).toContainText("This is not a web address");
  await field.fill("phone.example.test/");
  await popUp(page).getByRole("button", { name: "Save address" }).click();
  await expect(
    popUp(page).getByRole("img", { name: "QR code of the phone page" })
  ).toBeVisible();
  await expect(popUp(page)).toContainText(LINK);
  await expect(popUp(page)).toContainText("Add to Home Screen");
  // The other computer gets it as well.
  await expect
    .poll(
      () =>
        (cloud.appState?.payload.settings as Row | undefined)?.owner_phone_link
    )
    .toBe(LINK);
  expect(
    await popUp(page).evaluate((el) => el.scrollWidth <= el.clientWidth)
  ).toBe(true);
});

test("a check-in that is added today goes to the phone", async ({ page }) => {
  // Before 8:00 it would wait. These tests run at any hour.
  const noon = new Date(`${day(0)}T11:00:00Z`);
  await page.clock.setFixedTime(noon);
  const cloud = await useFakeCloud(page, { data: withLink() });
  cloud.rpc.phone_synced = () => null;
  cloud.rpc.phone_last_sync = () => null;
  const desktop = await useFakeDesktop(page);
  desktop.commands.kb_connect = () => lists(null);
  desktop.commands.kb_sync = () => lists(null);
  await page.goto("/settings/#krossbooking");
  const settings = page.getByRole("region", { name: "Krossbooking" });
  await untilSynced(desktop, () =>
    settings.getByRole("button", { name: /Log in/ }).click()
  );
  await expect.poll(() => asked(cloud, "phone_synced").length).toBe(1);
  expect(asked(cloud, "phone_synced")[0].body).toEqual({ p_failed: 0 });
  expect(asked(cloud, "/functions/v1/phone-alerts")).toEqual([]);

  desktop.commands.kb_sync = () => lists({ date: day(0), time: "15:00" });
  await untilSynced(desktop, () =>
    settings.getByRole("button", { name: "Sync now" }).first().click()
  );
  await expect
    .poll(() => asked(cloud, "/functions/v1/phone-alerts").length)
    .toBe(1);
  // It is made from the data in Supabase, so that has to be there before.
  const order = cloud.requests.map((r) => `${r.method} ${r.path}`);
  const alert = order.findIndex((r) => r.includes("phone-alerts"));
  expect(
    order.findLastIndex((r) => r.startsWith("POST /rest/v1/app_state?"))
  ).toBeLessThan(alert);
  const job = (cloud.appState?.payload.jobs as Row[]).find(
    (j) => j.place_name === "Casa Prova"
  );
  expect((job?.krossbooking as Row).check_in_added_at).toBeTruthy();
});

test("without a phone page nothing changes", async ({ page }) => {
  const cloud = await useFakeCloud(page);
  addKrossbookingPlace(cloud, "one", "Casa Una");
  const desktop = await useFakeDesktop(page);
  desktop.commands.kb_connect = () => lists(null);
  await page.goto("/settings/#krossbooking");
  await untilSynced(desktop, () =>
    page
      .getByRole("region", { name: "Krossbooking" })
      .getByRole("button", { name: /Log in/ })
      .click()
  );
  await page.waitForTimeout(1_000);
  expect(asked(cloud, "phone")).toEqual([]);
});

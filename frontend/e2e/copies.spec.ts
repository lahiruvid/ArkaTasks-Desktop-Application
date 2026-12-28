import { expect, test, type Page } from "@playwright/test";
import { ADMIN_EMAIL, day, useFakeCloud } from "./support/fake-cloud";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type Copies = {
  ids: () => Promise<string[]>;
  /** Copies of what is saved right now, as if they were made at these times */
  add: (times: number[]) => Promise<void>;
};
declare global {
  interface Window {
    copies: Copies;
    /** What the app has read out of the copies, for example "get last_good" */
    copyReads: string[];
  }
}

/** The copies that the app keeps on this computer (`backup.ts`), and what it reads of them. */
async function watchCopies(page: Page) {
  await page.addInitScript(() => {
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const open = async () => {
      const db = await done(indexedDB.open("dclean_backups_v1", 1));
      return { db, store: db.transaction("snapshots", "readwrite") };
    };
    window.copies = {
      ids: async () => {
        const { db, store } = await open();
        const ids = await done(store.objectStore("snapshots").getAllKeys());
        db.close();
        return ids as string[];
      },
      add: async (times) => {
        const payload = JSON.parse(localStorage.getItem("dclean_v1") ?? "{}");
        const { db, store } = await open();
        for (const [i, createdAt] of times.entries())
          await done(
            store.objectStore("snapshots").put({
              id: `snap_${createdAt}_old${i}`,
              createdAt,
              reason: "old",
              summary: `old copy ${i}`,
              places: payload.properties.length,
              employees: payload.employees.length,
              jobs: payload.jobs.length,
              contentScore: 1,
              payload,
            })
          );
        db.close();
      },
    };
    window.copyReads = [];
    for (const method of ["get", "getAll", "openCursor"] as const) {
      const original = IDBObjectStore.prototype[method] as (
        ...args: unknown[]
      ) => IDBRequest;
      Object.assign(IDBObjectStore.prototype, {
        [method](this: IDBObjectStore, ...args: unknown[]) {
          window.copyReads.push([method, ...args].join(" "));
          return original.apply(this, args);
        },
      });
    }
  });
}

/** Opens the Schedule of tomorrow, when the app has made its first copy. */
async function openSchedule(page: Page) {
  await page.goto("/calendar/");
  await expect(
    page.getByRole("button", { name: "Assign Anna Example to Belvedere Loft" })
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => indexedDB.databases()))
    .toContainEqual({ name: "dclean_backups_v1", version: 1 });
}

const tick = (page: Page, cleaner: string, place = "Belvedere Loft") =>
  page
    .getByRole("button", { name: `Assign ${cleaner} Example to ${place}` })
    .click();

const copyIds = (page: Page) => page.evaluate(() => window.copies.ids());
const addCopies = (page: Page, times: number[]) =>
  page.evaluate((all) => window.copies.add(all), times);

const timeOf = (id: string) => Number(id.split("_")[1]);
const dayInItaly = (time: number) =>
  new Date(time).toLocaleDateString("en-CA", { timeZone: "Europe/Rome" });

test("the newest 50 copies stay on the computer, and the last one of each earlier day", async ({
  page,
}) => {
  await useFakeCloud(page);
  await watchCopies(page);
  await openSchedule(page);
  // 200 copies as version 1.0.7 kept them: 20 on each of the last 10 days
  const now = Date.now();
  await addCopies(
    page,
    Array.from(
      { length: 200 },
      (_, i) =>
        now - Math.floor(i / 20) * 24 * HOUR - (i % 20) * MINUTE - 5 * MINUTE
    )
  );
  const before = await copyIds(page);
  expect(before.length).toBeGreaterThan(200);

  await tick(page, "Anna");
  await expect.poll(async () => (await copyIds(page)).length).toBeLessThan(70);

  const ids = await copyIds(page);
  expect(ids).toContain("last_good");
  const times = ids
    .filter((id) => id !== "last_good")
    .map(timeOf)
    .sort((a, b) => b - a);
  // The one of the tick is there, and the ones before it without a gap.
  expect(times[0]).toBeGreaterThan(now);
  const known = [...new Set([...times, ...before.map(timeOf)])]
    .filter((time) => time > 0)
    .sort((a, b) => b - a);
  expect(times.slice(0, 50)).toEqual(known.slice(0, 50));
  // After them only the last copy of each earlier day.
  const newestDays = new Set(times.slice(0, 50).map(dayInItaly));
  const lastOfDay = new Map<string, number>();
  for (const time of known)
    if (!lastOfDay.has(dayInItaly(time))) lastOfDay.set(dayInItaly(time), time);
  expect(times.slice(50)).toEqual(
    [...lastOfDay]
      .filter(([italianDay]) => !newestDays.has(italianDay))
      .map(([, time]) => time)
  );
});

test("a tick reads only the dates of the copies, not what is inside", async ({
  page,
}) => {
  const cloud = await useFakeCloud(page);
  await watchCopies(page);
  await openSchedule(page);
  await addCopies(
    page,
    Array.from({ length: 120 }, (_, i) => Date.now() - (i + 5) * MINUTE)
  );
  const jobsOfTomorrow = () =>
    (cloud.appState?.payload.jobs as { date: string }[]).filter(
      (job) => job.date === day(1)
    ).length;
  const saved = jobsOfTomorrow();
  await page.evaluate(() => (window.copyReads = []));

  for (const [i, place] of ["Belvedere Loft", "Duomo Studio"].entries()) {
    await tick(page, "Anna", place);
    await expect.poll(jobsOfTomorrow).toBe(saved + i + 1);
  }
  await expect.poll(async () => (await copyIds(page)).length).toBeLessThan(60);
  // At most the last good copy, once: the next one must not be worse.
  const reads = await page.evaluate(() => window.copyReads);
  expect(reads.filter((read) => read !== "get last_good")).toEqual([]);
  expect(reads.length).toBeLessThanOrEqual(1);
});

test("the owner can go back to a copy on this computer", async ({ page }) => {
  await useFakeCloud(page);
  await watchCopies(page);
  await openSchedule(page);
  // More than the 25 that the list had before, the oldest one from 40 days ago
  await addCopies(
    page,
    Array.from({ length: 40 }, (_, i) => Date.now() - (i + 1) * 24 * HOUR)
  );
  await tick(page, "Anna");
  await expect(page.getByText("2 of 4 places have cleaners")).toBeVisible();

  await page.goto("/settings/#backups");
  const backups = page.getByRole("region", { name: "Backups and recovery" });
  await backups
    .getByLabel("Retype your Google email to unlock")
    .fill(ADMIN_EMAIL);
  await backups
    .getByRole("button", { name: "Unlock advanced restore" })
    .click();
  const row = (text: string) =>
    backups.getByRole("listitem").filter({ hasText: text });
  await expect(row("Last good copy")).toHaveCount(1);
  await expect(row("old copy ")).toHaveCount(40);
  await row("old copy 39").getByRole("button", { name: "Restore" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Restore snapshot" })
    .click();
  await expect(backups.getByText(/^Restored on this device/)).toBeVisible();
});

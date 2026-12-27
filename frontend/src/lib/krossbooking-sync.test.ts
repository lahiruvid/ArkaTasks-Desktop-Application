// @vitest-environment jsdom
import { subDays } from "date-fns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleaningDay } from "@/lib/cleaning-day";
import type { CleaningRow } from "@/lib/desktop";
import {
  accountDay,
  connectAccount,
  hasNoCleanings,
  KB_FAILED_EVENT,
  missingDays,
  outcomeText,
  readStatus,
  syncAccount,
  syncAccounts,
  syncDays,
  syncDueAccounts,
} from "@/lib/krossbooking-sync";
import {
  getAllProperties,
  invalidateStoreCache,
  readStoreSnapshot,
} from "@/lib/store";

const EXPIRED = { login: true, message: "Krossbooking login expired." };
const desktop = vi.hoisted(() => ({
  connectKrossbooking: vi.fn(),
  readCleaningLists: vi.fn(),
  getKrossbookingSettings: vi.fn(),
  reportSaved: vi.fn(),
}));
const { pullFromCloud } = vi.hoisted(() => ({ pullFromCloud: vi.fn() }));
vi.mock("@/lib/cloud-sync", () => ({ pullFromCloud }));
vi.mock("@/lib/desktop", async (original) => ({
  ...(await original<object>()),
  ...desktop,
}));

const [today, tomorrow] = syncDays();
const row = (name: string): CleaningRow => ({
  id: "1",
  name,
  address: "Via Esempio 1",
  check_out: "",
  check_in: { date: tomorrow, time: null },
  guests: 2,
  beds_type: "",
  beds: null,
  notes: "",
  room_id: name,
  guests_leaving: 2,
  same_day: false,
  is_listed: true,
  next_known: true,
  unread: [],
});
const lists = (...names: string[]) => [
  { day: today, rows: names.map(row), skipped: 0, not_found: [], warnings: [] },
  { day: tomorrow, rows: [], skipped: 0, not_found: [], warnings: [] },
];
const account = (id: string) => ({
  id,
  name: `Name ${id}`,
  hotel_id: "demo",
});
const both = [account("first"), account("second")];
const failed = vi.fn();
window.addEventListener(KB_FAILED_EVENT, failed);

beforeEach(() => {
  localStorage.clear();
  invalidateStoreCache();
  failed.mockClear();
  desktop.connectKrossbooking.mockReset().mockResolvedValue(lists());
  desktop.readCleaningLists.mockReset().mockResolvedValue(lists());
  desktop.getKrossbookingSettings.mockResolvedValue({ accounts: both });
  desktop.reportSaved.mockReset();
});

describe("version 1.0.1", () => {
  const saveOld = (error: string | null) =>
    localStorage.setItem(
      "arkatasks_krossbooking_sync",
      JSON.stringify({
        goodAt: subDays(new Date(), 1).toISOString(),
        triedOn: "2020-01-01",
        error,
      })
    );

  it("its single account goes on as the first one, without a new login", async () => {
    saveOld(null);
    await syncDueAccounts({ appStarted: true });
    expect(desktop.readCleaningLists.mock.calls).toEqual([["first", today]]);
  });

  it("its last error is still there", () => {
    saveOld("Krossbooking login expired, connect again.");
    expect(readStatus("first").error?.login).toBe(true);
    expect(readStatus("second").error).toBeNull();
  });
});

describe("saving the jobs, the last step", () => {
  it("is told with its numbers", async () => {
    desktop.readCleaningLists.mockResolvedValue(lists("Suite Uno", "Loft"));
    await syncAccount("first");
    expect(desktop.reportSaved.mock.calls).toEqual([
      [
        "first",
        [today, tomorrow],
        { ok: { new_places: 2, added: 2, changed: 0, removed: 0 } },
      ],
    ]);
  });

  it("is told once when it fails, and the owner gets the alert", async () => {
    pullFromCloud.mockRejectedValueOnce(new Error("no space left"));
    await expect(syncAccount("first")).rejects.toThrow("no space left");
    expect(desktop.reportSaved.mock.calls).toEqual([
      ["first", [today, tomorrow], { error: "no space left" }],
    ]);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(readStatus("first").error?.message).toBe("no space left");
  });

  it("does not happen without a list: then Rust has told the failure", async () => {
    const error = { login: true, message: "Krossbooking login expired." };
    desktop.readCleaningLists.mockResolvedValue(
      [today, tomorrow].map((day) => ({ day, error }))
    );
    await expect(syncAccount("first")).rejects.toEqual(error);
    expect(desktop.reportSaved).not.toHaveBeenCalled();
  });
});

describe("syncDueAccounts", () => {
  it("does nothing before the first login", async () => {
    await syncDueAccounts({ appStarted: true });
    expect(desktop.readCleaningLists).not.toHaveBeenCalled();
  });

  it("runs every time the app opens, and once a day while it stays open", async () => {
    await connectAccount("first");
    expect(desktop.connectKrossbooking).toHaveBeenCalledWith("first", today);
    await syncDueAccounts({ appStarted: false });
    expect(desktop.readCleaningLists).not.toHaveBeenCalled();
    await syncDueAccounts({ appStarted: true });
    await syncDueAccounts({ appStarted: true });
    expect(desktop.readCleaningLists).toHaveBeenCalledTimes(2);
    vi.useFakeTimers({ now: Date.now() + 86_400_000, toFake: ["Date"] });
    await syncDueAccounts({ appStarted: false });
    await syncDueAccounts({ appStarted: false });
    vi.useRealTimers();
    expect(desktop.readCleaningLists.mock.calls.slice(2)).toEqual([
      ["first", tomorrow],
    ]);
  });

  it("an account that fails is tried and reported again at the next start", async () => {
    await connectAccount("first");
    desktop.readCleaningLists.mockRejectedValue(EXPIRED);
    await syncAccounts([account("first")]);
    await syncDueAccounts({ appStarted: false });
    expect(failed).toHaveBeenCalledTimes(1);
    await syncDueAccounts({ appStarted: true });
    expect(failed).toHaveBeenCalledTimes(2);

    desktop.readCleaningLists.mockResolvedValue(lists());
    await syncDueAccounts({ appStarted: true });
    expect(readStatus("first").error).toBeNull();
    expect(failed).toHaveBeenCalledTimes(2);
  });
});

describe("a failure of one account", () => {
  beforeEach(() => {
    desktop.readCleaningLists.mockImplementation((id: string) =>
      id === "first" ? Promise.reject(EXPIRED) : Promise.resolve(lists("Loft"))
    );
  });

  it("does not stop the other one", async () => {
    const outcomes = await syncAccounts(both);
    expect(outcomes.map((o) => o.ok)).toEqual([false, true]);
    expect(outcomes[0].text).toBe(EXPIRED.message);
    expect(getAllProperties().map((p) => p.name)).toContain("Loft");
    expect(missingDays(readStatus("first"))).toEqual([today, tomorrow]);
    expect(missingDays(readStatus("second"))).toEqual([]);
  });

  it("changes nothing in the places and jobs", async () => {
    const before = JSON.stringify(readStoreSnapshot());
    await syncAccounts([account("first")]);
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
    expect(readStatus("first")).toMatchObject({
      goodAt: null,
      triedOn: cleaningDay(),
      error: EXPIRED,
    });
  });
});

describe("a failure of one day", () => {
  const SERVER = { login: false, message: "Krossbooking has a problem." };
  const shown = () => getAllProperties().map((p) => p.name);

  it("saves the other day and says which one failed", async () => {
    desktop.readCleaningLists.mockResolvedValue([
      {
        day: today,
        rows: [row("Loft")],
        skipped: 0,
        not_found: [],
        warnings: [],
      },
      { day: tomorrow, error: SERVER },
    ]);
    const [outcome] = await syncAccounts([account("first")]);
    expect(outcome).toMatchObject({
      ok: false,
      text: "Tomorrow: Krossbooking has a problem. Today: 1 job. 1 new place.",
    });
    expect(shown()).toEqual(["Loft"]);
    const status = readStatus("first");
    expect(status.goodAt).not.toBeNull();
    expect(accountDay(status, today)).toBe("has-cleanings");
    expect(accountDay(status, tomorrow)).toBe("failed");
    expect(missingDays(status)).toEqual([tomorrow]);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("does not touch that day's jobs", async () => {
    const day = (name: string) => ({
      day: tomorrow,
      rows: [row(name)],
      skipped: 0,
      not_found: [],
      warnings: [],
    });
    desktop.readCleaningLists.mockResolvedValue([lists()[0], day("Loft")]);
    await syncAccounts([account("first")]);
    const before = JSON.stringify(readStoreSnapshot().jobs);
    desktop.readCleaningLists.mockResolvedValue([
      lists()[0],
      { day: tomorrow, error: SERVER },
    ]);
    await syncAccounts([account("first")]);
    expect(JSON.stringify(readStoreSnapshot().jobs)).toBe(before);
    // Its older list is still there.
    expect(missingDays(readStatus("first"))).toEqual([]);
  });

  it("is a failure of the account when both days failed", async () => {
    desktop.readCleaningLists.mockResolvedValue([
      { day: today, error: EXPIRED },
      { day: tomorrow, error: EXPIRED },
    ]);
    await syncAccounts([account("first")]);
    expect(readStatus("first")).toMatchObject({ goodAt: null, error: EXPIRED });
    expect(accountDay(readStatus("first"), today)).toBe("failed");
  });
});

describe("rooms that are not on the cleaning page", () => {
  it("are kept for their day until the next good sync", async () => {
    const [first, second] = lists("Loft");
    desktop.readCleaningLists.mockResolvedValueOnce([
      { ...first, not_found: ["Suite Tre"] },
      second,
    ]);
    const [outcome] = await syncAccounts([account("first")]);
    expect(outcome.text).toContain("No job for Suite Tre");
    expect(getAllProperties().map((p) => p.name)).toEqual(["Loft"]);
    expect(readStatus("first").notFound).toEqual({
      [today]: ["Suite Tre"],
      [tomorrow]: [],
    });
    await syncAccounts([account("first")]);
    expect(readStatus("first").notFound?.[today]).toEqual([]);
  });
});

describe("details that a list does not have", () => {
  it("are kept for their day until the next good sync", async () => {
    const [first, second] = lists("Loft");
    const incomplete = {
      ...first,
      rows: [{ ...first.rows[0], unread: ["check-out"] }],
      warnings: ["guests-differ"],
    };
    desktop.readCleaningLists.mockResolvedValue([incomplete, second]);
    await syncAccount("first");
    expect(readStatus("first")).toMatchObject({
      error: null,
      rows: { [today]: 1, [tomorrow]: 0 },
      missing: {
        [today]: { warnings: ["guests-differ"], unread: { "check-out": 1 } },
        [tomorrow]: { warnings: [], unread: {} },
      },
    });
    desktop.readCleaningLists.mockResolvedValue(lists("Loft"));
    await syncAccount("first");
    expect(readStatus("first").missing?.[today]).toEqual({
      warnings: [],
      unread: {},
    });
  });
});

describe("the days of a sync", () => {
  it("change at midnight in Italy, whatever the clock of the computer says", () => {
    expect(syncDays(new Date("2026-12-23T22:59:00Z"))).toEqual([
      "2026-12-23",
      "2026-12-24",
    ]);
    expect(syncDays(new Date("2026-12-23T23:00:00Z"))).toEqual([
      "2026-12-24",
      "2026-12-25",
    ]);
    // Summer time, and the end of a month
    expect(syncDays(new Date("2026-06-29T22:00:00Z"))).toEqual([
      "2026-06-30",
      "2026-07-01",
    ]);
  });

  it("that no sync has read yet are not empty", () => {
    expect(accountDay(readStatus("first"), today)).toBe("not-synced");
  });
});

describe("an empty day", () => {
  it("is not a failure", async () => {
    await syncAccounts([account("first")]);
    expect(hasNoCleanings(today)).toBe(true);
    expect(failed).not.toHaveBeenCalled();
  });

  it("is not said when one account has cleanings or fails", async () => {
    desktop.readCleaningLists.mockResolvedValueOnce(lists("Loft"));
    await syncAccounts(both);
    expect(hasNoCleanings(today)).toBe(false);
    expect(hasNoCleanings(tomorrow)).toBe(true);
    desktop.readCleaningLists.mockRejectedValue(EXPIRED);
    await syncAccounts([account("second")]);
    expect(hasNoCleanings(tomorrow)).toBe(false);
  });

  it("is not said before any sync", () => {
    expect(hasNoCleanings(today)).toBe(false);
  });
});

it("never runs two syncs at once: there is one Krossbooking window", async () => {
  let open = 0;
  let most = 0;
  desktop.readCleaningLists.mockImplementation(async () => {
    most = Math.max(most, ++open);
    await new Promise((done) => setTimeout(done, 5));
    open -= 1;
    return lists();
  });
  await Promise.all([syncAccounts(both), syncAccounts(both)]);
  expect(most).toBe(1);
});

it("says what a sync did, for both days", () => {
  const applied = {
    places: 12,
    newPlaces: 0,
    added: 1,
    changed: 3,
    moved: 0,
    removed: 0,
    jobs: { [tomorrow]: 7, [today]: 5 },
  };
  const list = { skipped: 0, not_found: [], warnings: [] };
  expect(outcomeText(applied, [list, list])).toBe(
    "Today: 5 jobs. Tomorrow: 7 jobs."
  );
  expect(
    outcomeText({ ...applied, newPlaces: 2, moved: 4, removed: 1 }, [
      { skipped: 1, not_found: ["Loft"] },
      { skipped: 0, not_found: ["Loft", "Suite Tre"] },
    ])
  ).toBe(
    "Today: 5 jobs. Tomorrow: 7 jobs. 2 new places. 1 job with a cleaner is no longer in Krossbooking. 4 older jobs moved to the day Krossbooking listed them. No job for Loft, Suite Tre: not found on the cleaning page. 1 row could not be read and was left out."
  );
});

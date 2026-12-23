// @vitest-environment jsdom
import { format, subDays } from "date-fns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CleaningRow } from "@/lib/desktop";
import {
  connectAccount,
  hasNoCleanings,
  KB_FAILED_EVENT,
  missingDays,
  outcomeText,
  readStatus,
  syncAccounts,
  syncDays,
  syncDueAccounts,
} from "@/lib/krossbooking-sync";
import { getAllProperties, readStoreSnapshot } from "@/lib/store";

const EXPIRED = { login: true, message: "Krossbooking login expired." };
const desktop = vi.hoisted(() => ({
  connectKrossbooking: vi.fn(),
  readCleaningLists: vi.fn(),
  getKrossbookingSettings: vi.fn(),
}));
vi.mock("@/lib/cloud-sync", () => ({ pullFromCloud: vi.fn() }));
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
});
const lists = (...names: string[]) => [
  { day: today, rows: names.map(row), skipped: 0 },
  { day: tomorrow, rows: [], skipped: 0 },
];
const account = (id: string) => ({ id, name: `Name ${id}`, hotel_id: "demo" });
const both = [account("first"), account("second")];
const failed = vi.fn();
window.addEventListener(KB_FAILED_EVENT, failed);

beforeEach(() => {
  localStorage.clear();
  failed.mockClear();
  desktop.connectKrossbooking.mockReset().mockResolvedValue(lists());
  desktop.readCleaningLists.mockReset().mockResolvedValue(lists());
  desktop.getKrossbookingSettings.mockResolvedValue({ accounts: both });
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

describe("syncDueAccounts", () => {
  it("does nothing before the first login", async () => {
    await syncDueAccounts({ appStarted: true });
    expect(desktop.readCleaningLists).not.toHaveBeenCalled();
  });

  it("runs once a day after that", async () => {
    await connectAccount("first");
    expect(desktop.connectKrossbooking).toHaveBeenCalledWith("first", today);
    await syncDueAccounts({ appStarted: true });
    expect(desktop.readCleaningLists).not.toHaveBeenCalled();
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
      triedOn: format(new Date(), "yyyy-MM-dd"),
      error: EXPIRED,
    });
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

it("says what a sync did", () => {
  const applied = { places: 12, newPlaces: 2, added: 1, changed: 3, moved: 0 };
  expect(outcomeText(applied, 0)).toBe(
    "12 places read, 2 new. 1 new job, 3 changed."
  );
  expect(outcomeText({ ...applied, moved: 4 }, 1)).toBe(
    "12 places read, 2 new. 1 new job, 3 changed. 4 older jobs moved to the day Krossbooking listed them. 1 row could not be read and was left out."
  );
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleaningDay, shiftDay } from "@/lib/cleaning-day";
import type { CleaningRow } from "@/lib/desktop";
import {
  KB_FAILED_EVENT,
  syncAccount,
  syncAccounts,
  syncForPhone,
} from "@/lib/krossbooking-sync";
import {
  isNewCheckIn,
  isSyncDue,
  isWorkingDay,
  pullIfChanged,
  resetPhoneAlerts,
} from "@/lib/phone-alerts";
import {
  flushPendingLocalWrite,
  invalidateStoreCache,
  readStoreSnapshot,
  saveSettings,
} from "@/lib/store";

const mocks = vi.hoisted(() => ({
  getKrossbookingSettings: vi.fn(),
  readCleaningLists: vi.fn(),
  reportSaved: vi.fn(),
  pullFromCloud: vi.fn(),
  pushToCloud: vi.fn(),
  getCloudVersion: vi.fn(),
  rpc: vi.fn(),
  invoke: vi.fn(),
  maybeSingle: vi.fn(),
}));
const { getKrossbookingSettings, readCleaningLists } = mocks;
vi.mock("@/lib/desktop", async (original) => ({
  ...(await original<object>()),
  isDesktopApp: () => true,
  getKrossbookingSettings: mocks.getKrossbookingSettings,
  readCleaningLists: mocks.readCleaningLists,
  reportSaved: mocks.reportSaved,
  sendProblem: () => Promise.resolve(),
}));
vi.mock("@/lib/cloud-sync", () => ({
  pullFromCloud: mocks.pullFromCloud,
  pushToCloud: mocks.pushToCloud,
  getCloudVersion: mocks.getCloudVersion,
}));
vi.mock("@/lib/supabase", () => ({
  getSupabaseClient: () =>
    Promise.resolve({
      rpc: mocks.rpc,
      functions: { invoke: mocks.invoke },
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: mocks.maybeSingle }) }),
      }),
    }),
}));

/** 12:00 in Italy. */
const NOON = new Date("2026-12-30T11:00:00Z");
const today = "2026-12-30";
const tomorrow = "2026-12-31";
const row = (checkIn: string | null, extra = {}): CleaningRow => ({
  id: "1",
  name: "Casa Prova",
  address: "Via Esempio 1",
  check_out: "10:00",
  check_in: checkIn ? { date: checkIn, time: "15:00" } : null,
  guests: 2,
  beds_type: "",
  beds: null,
  notes: "",
  room_id: "1",
  guests_leaving: 2,
  same_day: checkIn === today,
  is_listed: true,
  next_known: true,
  unread: [],
  ...extra,
});
const lists = (first: CleaningRow[], second: CleaningRow[] = []) =>
  [first, second].map((rows, i) => ({
    day: [today, tomorrow][i],
    rows,
    skipped: 0,
    not_found: [],
    warnings: [],
  }));
const EXPIRED = { login: true, message: "Krossbooking login expired." };
const sync = async (first: CleaningRow[], second?: CleaningRow[]) => {
  readCleaningLists.mockResolvedValueOnce(lists(first, second));
  await syncAccount("a");
  await vi.advanceTimersByTimeAsync(0);
};
const addedAt = () =>
  readStoreSnapshot().jobs[0].krossbooking?.check_in_added_at;
const minutes = (n: number) =>
  vi.setSystemTime(new Date(Date.now() + n * 60_000));
const failed = vi.fn();
window.addEventListener(KB_FAILED_EVENT, failed);

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOON });
  localStorage.clear();
  invalidateStoreCache();
  resetPhoneAlerts();
  for (const mock of [...Object.values(mocks), failed]) mock.mockReset();
  getKrossbookingSettings.mockResolvedValue({
    accounts: [{ id: "a", name: "Account", hotel_id: "demo" }],
  });
  mocks.pushToCloud.mockResolvedValue(true);
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  mocks.invoke.mockResolvedValue({ data: null, error: null });
  saveSettings({ owner_phone_link: "https://phone.example.test" });
  flushPendingLocalWrite();
});

describe("a check-in that is new today", () => {
  it("is found when the place had only a check-out", async () => {
    await sync([row(null)]);
    expect(addedAt()).toBeUndefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
    await sync([row(today)]);
    expect(addedAt()).toBe(NOON.toISOString());
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("phone-alerts", {
      body: { action: "send" },
    });
  });

  it("is also one that was on a later day before", async () => {
    await sync([row(shiftDay(today, 3))]);
    await sync([row(today)]);
    expect(addedAt()).toBeTruthy();
  });

  it("keeps its first time, and is asked about again: an alert can have failed", async () => {
    await sync([row(null)]);
    await sync([row(today)]);
    const first = addedAt();
    minutes(15);
    await sync([row(today, { guests: 5 })]);
    expect(addedAt()).toBe(first);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });

  it("is not one that was there from the start", async () => {
    await sync([row(today)]);
    await sync([row(today, { guests: 3 })]);
    expect(addedAt()).toBeUndefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("is not one for tomorrow", async () => {
    const coming = row(tomorrow, { same_day: true });
    await sync([], [row(null)]);
    await sync([], [coming]);
    expect(addedAt()).toBeUndefined();
    vi.setSystemTime(new Date("2026-12-31T08:00:00Z"));
    expect(isNewCheckIn(readStoreSnapshot().jobs[0], tomorrow)).toBe(false);
  });

  it("does not wake the owner: what the night finds is sent at 8:00", async () => {
    vi.setSystemTime(new Date("2026-12-29T23:10:00Z"));
    await sync([row(null)]);
    await sync([row(today)]);
    expect(addedAt()).toBeTruthy();
    expect(mocks.invoke).not.toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-12-30T07:00:00Z"));
    readCleaningLists.mockResolvedValue(lists([row(today)]));
    await syncForPhone();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });

  it("is forgotten when Krossbooking takes it away again", async () => {
    await sync([row(null)]);
    await sync([row(today)]);
    await sync([row(null)]);
    expect(addedAt()).toBeUndefined();
  });
});

describe("the time of the last sync", () => {
  it("is told after the upload, with the accounts that failed", async () => {
    await sync([row(null)]);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("phone_synced", {
      p_failed: 0,
    });
    expect(mocks.pushToCloud.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.rpc.mock.invocationCallOrder[0]
    );
  });

  it("stays the old one when nothing worked or nothing was uploaded", async () => {
    readCleaningLists.mockRejectedValue(EXPIRED);
    await syncAccounts([{ id: "a", name: "A", hotel_id: "demo" }]);
    await vi.advanceTimersByTimeAsync(0);
    mocks.pushToCloud.mockResolvedValue(false);
    await sync([row(null)]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("never makes a sync fail", async () => {
    mocks.rpc.mockRejectedValue(new Error("no connection"));
    await expect(sync([row(null)])).resolves.toBeUndefined();
  });

  it("is nothing without a phone page", async () => {
    saveSettings({ owner_phone_link: "" });
    await sync([row(null)]);
    await sync([row(today)]);
    expect([mocks.rpc, mocks.invoke, mocks.pushToCloud]).toSatisfy(
      (all: ReturnType<typeof vi.fn>[]) =>
        all.every((f) => f.mock.calls.length === 0)
    );
    minutes(60);
    expect(await isSyncDue()).toBe(false);
  });
});

describe("the syncs by the clock", () => {
  it("run from 8:00 to 19:00 in Italy, in winter and in summer", () => {
    const at = (time: string) => isWorkingDay(new Date(time));
    expect(at("2026-12-30T06:59:00Z")).toBe(false);
    expect(at("2026-12-30T07:00:00Z")).toBe(true);
    expect(at("2026-12-30T17:59:00Z")).toBe(true);
    expect(at("2026-12-30T18:00:00Z")).toBe(false);
    expect(at("2027-07-01T06:00:00Z")).toBe(true);
    expect(at("2027-07-01T17:00:00Z")).toBe(false);
  });

  it("come every 15 minutes, also after one by hand", async () => {
    await sync([row(null)]);
    readCleaningLists.mockClear().mockResolvedValue(lists([row(null)]));
    minutes(14);
    await syncForPhone();
    expect(readCleaningLists).not.toHaveBeenCalled();
    minutes(1);
    await syncForPhone();
    await syncForPhone();
    expect(readCleaningLists).toHaveBeenCalledTimes(1);
  });

  it("wait when another computer has just done it", async () => {
    mocks.rpc.mockResolvedValue({
      data: new Date(NOON.getTime() - 5 * 60_000).toISOString(),
      error: null,
    });
    expect(await isSyncDue()).toBe(false);
    minutes(9);
    expect(await isSyncDue()).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    minutes(1);
    expect(await isSyncDue()).toBe(true);
  });

  it("do not depend on the other computer's clock or on an answer", async () => {
    mocks.rpc.mockResolvedValue({ data: "2026-12-30T13:00:00Z", error: null });
    expect(await isSyncDue()).toBe(true);
    minutes(15);
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "x" } });
    expect(await isSyncDue()).toBe(true);
  });

  it("leave an account alone whose login failed, and tell about a failure once", async () => {
    await sync([row(null)]);
    readCleaningLists.mockClear();
    readCleaningLists.mockRejectedValue({ login: false, message: "No page." });
    for (let n = 0; n < 2; n++) {
      minutes(16);
      await syncForPhone();
    }
    expect(readCleaningLists).toHaveBeenCalledTimes(2);
    expect(failed).toHaveBeenCalledTimes(1);
    readCleaningLists.mockClear().mockRejectedValue(EXPIRED);
    for (let n = 0; n < 3; n++) {
      minutes(16);
      await syncForPhone();
    }
    expect(readCleaningLists).toHaveBeenCalledTimes(1);
  });
});

describe("the download before a sync", () => {
  it("is skipped only when this computer has the newest data", async () => {
    mocks.getCloudVersion.mockReturnValue(NOON.getTime());
    mocks.maybeSingle.mockResolvedValue({
      data: { updated_at: "2026-12-30T11:00:00+00:00" },
    });
    await pullIfChanged();
    expect(mocks.pullFromCloud).not.toHaveBeenCalled();
    mocks.maybeSingle.mockResolvedValue({
      data: { updated_at: "2026-12-30T11:00:01+00:00" },
    });
    await pullIfChanged();
    mocks.maybeSingle.mockResolvedValue({
      data: null,
      error: { message: "x" },
    });
    await pullIfChanged();
    mocks.getCloudVersion.mockReturnValue(0);
    await pullIfChanged();
    expect(mocks.pullFromCloud).toHaveBeenCalledTimes(3);
  });
});

it("uses the day in Italy", () => expect(cleaningDay(NOON)).toBe(today));

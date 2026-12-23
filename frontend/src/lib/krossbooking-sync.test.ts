// @vitest-environment jsdom
import { format, subDays } from "date-fns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  connectAndSync,
  outcomeText,
  readSyncStatus,
  syncOncePerDay,
} from "@/lib/krossbooking-sync";

const EXPIRED = "Krossbooking login expired, connect again.";
const empty = { hotel_id: "demo-hotel", rows: [], skipped: 0 };
const desktop = vi.hoisted(() => ({ connect: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/cloud-sync", () => ({ pullFromCloud: vi.fn() }));
vi.mock("@/lib/desktop", () => ({
  connectKrossbooking: desktop.connect,
  readCleaningLists: desktop.read,
  errorText: String,
}));

const today = format(new Date(), "yyyy-MM-dd");
const save = (goodDaysAgo: number, triedOn: string) =>
  localStorage.setItem(
    "arkatasks_krossbooking_sync",
    JSON.stringify({
      goodAt: subDays(new Date(), goodDaysAgo).toISOString(),
      triedOn,
      error: null,
    })
  );

beforeEach(() => {
  localStorage.clear();
  desktop.connect.mockReset().mockResolvedValue(empty);
  desktop.read.mockReset().mockResolvedValue(empty);
});

describe("syncOncePerDay", () => {
  it("does nothing before the first connection", async () => {
    await syncOncePerDay({ again: true });
    expect(desktop.read).not.toHaveBeenCalled();
  });

  it("runs once a day after that", async () => {
    await connectAndSync();
    expect(desktop.connect).toHaveBeenCalledWith(today);
    await syncOncePerDay({ again: true });
    expect(desktop.read).not.toHaveBeenCalled();

    save(1, "2020-01-01");
    await syncOncePerDay({ again: false });
    await syncOncePerDay({ again: true });
    expect(desktop.read).toHaveBeenCalledTimes(1);
    expect(desktop.read).toHaveBeenCalledWith(today);
  });

  it("keeps the reason of a failure and tries again only on a new start", async () => {
    save(1, "2020-01-01");
    desktop.read.mockRejectedValue(EXPIRED);
    await expect(syncOncePerDay({ again: false })).rejects.toBe(EXPIRED);
    expect(readSyncStatus()).toMatchObject({ triedOn: today, error: EXPIRED });
    await syncOncePerDay({ again: false });
    expect(desktop.read).toHaveBeenCalledTimes(1);

    desktop.read.mockResolvedValue(empty);
    await syncOncePerDay({ again: true });
    expect(readSyncStatus().error).toBeNull();
  });
});

it("says what a sync did", () => {
  const applied = {
    places: 12,
    newPlaces: 2,
    changedPlaces: 0,
    newJobs: 1,
    changedJobs: 3,
  };
  expect(outcomeText(applied, 0)).toBe(
    "12 places read, 2 new. 1 new job, 3 changed."
  );
  expect(outcomeText(applied, 1)).toContain(
    "1 row could not be read and was left out."
  );
});

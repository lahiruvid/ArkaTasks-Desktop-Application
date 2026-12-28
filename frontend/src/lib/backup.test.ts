// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { copiesToDelete, DAILY_COPIES, NEWEST_COPIES } from "@/lib/backup";

const HOUR = 60 * 60_000;
const NOW = Date.parse("2027-03-20T15:00:00Z");
/** The id of a copy that was made so many hours ago */
const copy = (hoursAgo: number) => `snap_${NOW - hoursAgo * HOUR}_abc123`;
const copies = (count: number, everyHours: number) =>
  Array.from({ length: count }, (_, i) => copy(i * everyHours));

/** The ids that stay, the newest first */
const kept = (ids: string[]) => {
  const deleted = new Set(copiesToDelete(ids));
  return ids.filter((id) => !deleted.has(id));
};

describe("the copies on this computer", () => {
  it("the newest ones stay, and of the days before the last one", () => {
    // 15 copies a day from 1:00 to 15:00, on 100 days
    const ids = Array.from({ length: 100 }, (_, day) =>
      Array.from({ length: 15 }, (_, i) => copy(day * 24 + i))
    ).flat();
    const left = kept(ids);
    expect(left.slice(0, NEWEST_COPIES)).toEqual(ids.slice(0, NEWEST_COPIES));
    // The newest ones are from the last 4 days.
    expect(left.slice(NEWEST_COPIES)).toEqual(
      Array.from({ length: DAILY_COPIES - 4 }, (_, i) => copy((i + 4) * 24))
    );
  });

  it("a computer that was off for a long time keeps its old copies", () => {
    const old = copies(30, 24).map((_, i) => copy(24 * 200 + i * 24));
    expect(kept([copy(0), ...old])).toHaveLength(31);
  });

  it("never the last good one, and nothing while there are few", () => {
    const ids = ["last_good", ...copies(NEWEST_COPIES, 1)];
    expect(copiesToDelete(ids)).toEqual([]);
    expect(copiesToDelete(["last_good", ...copies(500, 0.01)])).not.toContain(
      "last_good"
    );
  });
});

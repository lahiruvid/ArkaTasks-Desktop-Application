import { describe, expect, it } from "vitest";
import type { CleaningList, CleaningRow } from "@/lib/desktop";
import {
  missingIn,
  missingLines,
  unreadText,
} from "@/lib/krossbooking-missing";
import type { UnreadDetail } from "@/types/database";

const list = (
  warnings: CleaningList["warnings"],
  ...unread: UnreadDetail[][]
): CleaningList => ({
  day: "2099-06-08",
  rows: unread.map((details) => ({ unread: details }) as CleaningRow),
  skipped: 0,
  not_found: [],
  warnings,
});

describe("what a sync did not find", () => {
  it("is counted over both days, with the class on Krossbooking's page", () => {
    const today = missingIn(
      list([], ["guests-leaving", "check-out"], [], ["guests-leaving"])
    );
    const tomorrow = missingIn(list([], ["guests-leaving", "check-in"]));
    expect(missingLines([today, tomorrow])).toEqual([
      "No check-out time in 1 place: class fa-clock-o not found.",
      "No leaving guests in 3 places: class fa-user or fa-male not found.",
      "No check-in time in 1 place: class fa-clock-o not found.",
    ]);
  });

  it("says once that a total is another one, and leaves the CSV to its own alert", () => {
    const day = missingIn(list(["csv-failed", "guests-differ"], []));
    expect(missingLines([day, day])).toEqual([
      "The number of guests is not Krossbooking's total.",
    ]);
  });

  it("is nothing after a good sync", () => {
    expect(missingLines([missingIn(list([], [], []))])).toEqual([]);
  });

  it("is named for one place", () => {
    expect(unreadText(["guests-arriving", "check-out"])).toBe(
      "Not found in Krossbooking: check-out time, next guests"
    );
  });
});

import { describe, expect, it } from "vitest";
import {
  groups,
  longDayText,
  problemText,
  timeTexts,
  updatedText,
  type Day,
  type Place,
} from "./day";

const TODAY = "2026-12-30";
const place = (name: string, extra: Partial<Place> = {}): Place => ({
  jobId: name,
  name,
  singleBeds: 1,
  doubleBeds: 1,
  isCleaned: false,
  isKrossbooking: true,
  checkOut: "10:00",
  checkInDate: TODAY,
  checkInTime: "15:00",
  guests: 2,
  cleaners: [],
  isNew: false,
  ...extra,
});
const day = (extra: Partial<Day> = {}): Day => ({
  day: TODAY,
  company: null,
  syncedAt: "2026-12-30T13:15:00+00:00",
  failed: 0,
  places: [],
  ...extra,
});
/** 14:20 in Italy */
const NOW = new Date("2026-12-30T13:20:00Z");

describe("the times on a card", () => {
  it("say what Krossbooking says", () => {
    expect(timeTexts(place("A"), TODAY)).toEqual(["Out 10:00", "In 15:00"]);
    expect(timeTexts(place("A", { checkInDate: "2026-12-31" }), TODAY)).toEqual(
      ["Out 10:00", "In 31 Dec 15:00"]
    );
  });
  it("say what it does not say", () => {
    const bare = { checkOut: "", checkInTime: null };
    expect(timeTexts(place("A", bare), TODAY)).toEqual([
      "Out time not given",
      "In time not given",
    ]);
    expect(timeTexts(place("A", { checkInDate: null }), TODAY)[1]).toBe(
      "No next guests yet"
    );
  });
});

it("puts the places in order: new, today by time, later by date", () => {
  const result = groups(
    day({
      places: [
        place("None", { checkInDate: null }),
        place("Later", { checkInDate: "2027-01-02" }),
        place("Tomorrow", { checkInDate: "2026-12-31" }),
        place("No time", { checkInTime: null }),
        place("Five", { checkInTime: "17:00" }),
        place("Three"),
        place("New", { isNew: true, checkInTime: "18:00" }),
      ],
    })
  );
  const names = (places: Place[]) => places.map((p) => p.name);
  expect(names(result.added)).toEqual(["New"]);
  expect(names(result.today)).toEqual(["Three", "Five", "No time"]);
  expect(names(result.later)).toEqual(["Tomorrow", "Later", "None"]);
});

describe("the last update", () => {
  it("is in Italian time, whatever clock the phone has", () => {
    expect(updatedText(day())).toBe("Updated 14:15");
    expect(updatedText(day({ syncedAt: "2026-12-29T17:45:00Z" }))).toBe(
      "Updated 29 Dec 18:45"
    );
    expect(updatedText(day({ syncedAt: null }))).toBe("Not updated yet");
    expect(longDayText(TODAY)).toBe("Wednesday 30 Dec");
  });
  it("tells when the computer is silent, only in the working day", () => {
    expect(problemText(day(), NOW)).toBeNull();
    const old = day({ syncedAt: "2026-12-30T12:30:00Z" });
    expect(problemText(old, NOW)).toContain("No news from the computer");
    expect(problemText(old, new Date("2026-12-30T20:00:00Z"))).toBeNull();
    expect(problemText(day({ syncedAt: null }), NOW)).toContain("No news");
  });
  it("tells when a Krossbooking account failed", () => {
    expect(problemText(day({ failed: 1 }), NOW)).toContain(
      "1 Krossbooking account does not work"
    );
  });
});

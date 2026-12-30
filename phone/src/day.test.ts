import { describe, expect, it } from "vitest";
import {
  groups,
  loginProblem,
  longDayText,
  timeTexts,
  updatedText,
  type Day,
  type Login,
  type Place,
} from "./day";

const TODAY = "2026-12-30";
const place = (name: string, extra: Partial<Place> = {}): Place => ({
  key: name,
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
  alertId: null,
  ...extra,
});
const login = (extra: Partial<Login> = {}): Login => ({
  id: 1,
  hotelId: "demo-hotel",
  hotel: "Hotel Demo",
  username: "mario",
  problem: null,
  detail: null,
  since: null,
  isStopped: false,
  readAt: "2026-12-30T13:15:00+00:00",
  ...extra,
});
const day = (extra: Partial<Day> = {}): Day => ({
  day: TODAY,
  logins: [login()],
  places: [],
  ...extra,
});
/** A clock in Italy, where it is one hour later than UTC in winter */
const at = (time: string) => new Date(`2026-12-30T${time}:00+01:00`);

describe("the times on a card", () => {
  it("say what Krossbooking says", () => {
    expect(timeTexts(place("A"), TODAY)).toEqual(["Out 10:00", "In 15:00"]);
    expect(timeTexts(place("A", { checkInDate: "2026-12-31" }), TODAY)).toEqual(
      ["Out 10:00", "In 31 Dec 15:00"]
    );
  });
  it("say what it does not say", () => {
    const bare = { checkOut: null, checkInTime: null };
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
        place("New", { alertId: 7, checkInTime: "18:00" }),
      ],
    })
  );
  const names = (places: Place[]) => places.map((p) => p.name);
  expect(names(result.added)).toEqual(["New"]);
  expect(names(result.today)).toEqual(["Three", "Five", "No time"]);
  expect(names(result.later)).toEqual(["Tomorrow", "Later", "None"]);
});

it("tells the newest update in Italian time, whatever clock the phone has", () => {
  expect(updatedText(day())).toBe("Updated 14:15");
  const older = login({ readAt: "2026-12-29T17:45:00Z" });
  expect(updatedText(day({ logins: [older] }))).toBe("Updated 29 Dec 18:45");
  expect(updatedText(day({ logins: [login(), older] }))).toBe("Updated 14:15");
  const never = login({ readAt: null });
  expect(updatedText(day({ logins: [never] }))).toBe("Not updated yet");
  expect(updatedText(day({ logins: [] }))).toBe("Not updated yet");
  expect(longDayText(TODAY)).toBe("Wednesday 30 Dec");
});

describe("what is wrong with a login", () => {
  const text = (extra: Partial<Login>, time = "14:20") =>
    loginProblem(login(extra), TODAY, at(time));
  const since = "2026-12-30T08:00:00Z";

  it("is said in words", () => {
    expect(text({})).toBeNull();
    expect(text({ problem: "login", since })).toContain("Type it again");
    expect(text({ problem: "refused", since })).toContain("Log in there");
    expect(text({ problem: "no-answer", since })).toContain("since 09:00");
    expect(text({ problem: "changed", since })).toContain("since 09:00");
    const yesterday = "2026-12-29T17:00:00Z";
    expect(text({ problem: "changed", since: yesterday })).toContain(
      "since 29 Dec 18:00"
    );
    expect(text({ problem: "blocked", since })).not.toContain("tomorrow");
    expect(text({ problem: "blocked", since, isStopped: true })).toContain(
      "tomorrow at 8:00"
    );
  });
  it("is also a check that does not come, in the working day", () => {
    const old = { readAt: "2026-12-30T12:30:00Z" };
    expect(text(old)).toContain("No check since 13:30");
    expect(text(old, "14:05")).toBeNull();
    expect(text(old, "19:00")).toBeNull();
    // The first check of the day has some time.
    const night = { readAt: "2026-12-29T18:00:00Z" };
    expect(text(night, "08:10")).toBeNull();
    expect(text(night, "08:40")).toContain("No check since 29 Dec 19:00");
    expect(text({ readAt: null })).toContain("since this morning");
  });
});

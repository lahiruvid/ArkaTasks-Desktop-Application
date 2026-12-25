import { describe, expect, it } from "vitest";
import { hotelBook, mergeHotels, sourceOf } from "@/lib/krossbooking-hotels";
import type { Job, Property } from "@/types/database";

const account = (id: string, hotel_id: string, name = `Name ${id}`) => ({
  id,
  hotel_id,
  name,
});
const hotel = (name: string, day: number) => ({
  name,
  updated_at: `2026-12-0${day}T00:00:00.000Z`,
});

describe("sourceOf", () => {
  const accounts = [
    account("first", "demo-centre", "City centre"),
    account("a1", "demo-station"),
    account("a2", "demo-station"),
  ];

  it("gives the hotel and the name of an account", () => {
    expect(sourceOf(accounts, "first")).toEqual({
      accountId: "first",
      hotelId: "demo-centre",
      name: "City centre",
      isWholeHotel: true,
    });
  });

  it("says when two logins open the same hotel", () => {
    expect(sourceOf(accounts, "a1").isWholeHotel).toBe(false);
  });

  it("refuses an account that was removed", () => {
    expect(() => sourceOf(accounts, "gone")).toThrow("does not exist any more");
  });
});

describe("mergeHotels", () => {
  it("takes the newest name of each hotel", () => {
    const [mine, other] = [
      { centre: hotel("City centre", 2), old: hotel("Old town", 1) },
      { centre: hotel("Account 1", 1), station: hotel("Station", 1) },
    ];
    const both = { ...other, ...mine };
    expect(mergeHotels(mine, other)).toEqual(both);
    expect(mergeHotels(other, mine)).toEqual(both);
  });

  it("ignores data that is not a list of hotels", () => {
    for (const raw of [undefined, null, "text", { a: null, b: { name: "" } }])
      expect(mergeHotels(raw)).toBeUndefined();
  });
});

describe("hotelBook", () => {
  const book = hotelBook({ "demo-centre": hotel("City centre", 1) }, [
    account("first", "demo-centre", "Account 1"),
    account("a1", "demo-station", "Station"),
  ]);
  const place = (extra: Partial<Property> = {}) => extra as Property;
  const job = (krossbooking: object) => ({ krossbooking }) as unknown as Job;

  it("knows the hotel from the job, then from the place", () => {
    const station = place({ external_hotel: "demo-station" });
    expect(book.hotelOf(station, job({ hotel_id: "demo-centre" }))).toBe(
      "demo-centre"
    );
    expect(book.hotelOf(station, job({}))).toBe("demo-station");
    expect(book.hotelOf(station, undefined)).toBe("demo-station");
  });

  it("knows it from this computer's account, for what is older", () => {
    expect(book.hotelOf(place(), job({ account_id: "a1" }))).toBe(
      "demo-station"
    );
    expect(book.hotelOf(place({ external_account: "a1" }), undefined)).toBe(
      "demo-station"
    );
    expect(book.hotelOf(place(), undefined)).toBe("demo-centre");
    expect(book.hotelOf(place(), job({ account_id: "elsewhere" }))).toBe(
      undefined
    );
  });

  it("has a name for every hotel", () => {
    expect(
      ["demo-centre", "demo-station", "demo-new"].map(book.nameOf)
    ).toEqual(["City centre", "Station", "demo-new"]);
  });
});

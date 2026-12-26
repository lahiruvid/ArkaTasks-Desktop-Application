import { describe, expect, it } from "vitest";
import { hotelBook } from "@/lib/krossbooking-hotels";
import { findPlaces, placeGroups } from "@/lib/place-groups";
import { normalizeProperty } from "@/lib/records";
import type { Property } from "@/types/database";

const place = (name: string, extra: Partial<Property> = {}) =>
  normalizeProperty({ id: name, name, single_beds: 1, ...extra });
const listed = (name: string, external_hotel?: string, extra = {}) =>
  place(name, {
    external_source: "krossbooking",
    external_key: `kb:${name}|`,
    external_account: "of-another-computer",
    external_hotel,
    ...extra,
  });
const hotels = hotelBook({
  "demo-b": { name: "Aurora", updated_at: "2026-12-01T00:00:00Z" },
});
const places = [
  place("Casa Olivo", { owner: "Owner One" }),
  listed("Suite 1", "demo-a", { address: "Via Esempio 1" }),
  listed("Suite 2", "demo-b", { single_beds: 0 }),
  listed("Suite 3"),
  // The owner's own place, which a hotel has too
  place("Suite 4", { external_hotel: "demo-a" }),
];
const names = (list: Property[]) => list.map((p) => p.name);

describe("the places on the Properties screen", () => {
  it("are hotel by hotel, and the owner's own places come last", () => {
    const groups = placeGroups(places, hotels).map((g) => [
      g.title,
      g.hotelId,
      names(g.places),
      g.withoutBeds,
    ]);
    expect(groups).toEqual([
      ["Aurora", "demo-b", ["Suite 2"], 1],
      ["demo-a", "", ["Suite 1", "Suite 4"], 0],
      ["Hotel not known yet", "", ["Suite 3"], 0],
      ["Added by you", "", ["Casa Olivo"], 0],
    ]);
    expect(placeGroups([places[0]], hotels)).toHaveLength(1);
  });

  it("are found by name, owner, address and filter", () => {
    expect(names(findPlaces(places, "all", " via ES"))).toEqual(["Suite 1"]);
    expect(names(findPlaces(places, "all", "owner one"))).toEqual([
      "Casa Olivo",
    ]);
    expect(names(findPlaces(places, "beds", ""))).toEqual(["Suite 2"]);
    expect(findPlaces(places, "krossbooking", "")).toHaveLength(4);
  });
});

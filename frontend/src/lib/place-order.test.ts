import { describe, expect, it } from "vitest";
import {
  mergeScheduleOrder,
  moveItem,
  sortByOrder,
  withArranged,
} from "@/lib/place-order";

const place = (id: string, created_at = "2026-01-01") => ({
  id,
  name: id.toUpperCase(),
  created_at,
});
const ids = (places: { id: string }[]) => places.map((p) => p.id).join("");

describe("the owner's order", () => {
  it("puts new places at the bottom, the newest last", () => {
    const places = [
      place("z", "2026-03-01"),
      place("y", "2026-02-01"),
      place("a"),
      place("b"),
    ];
    expect(ids(sortByOrder(places, ["b", "a"]))).toBe("bayz");
  });

  it("moves one row", () => {
    expect(moveItem(["a", "b", "c", "d"], 0, 2).join("")).toBe("bcad");
    expect(moveItem(["a", "b", "c", "d"], 3, 1).join("")).toBe("adbc");
  });

  it("keeps the spot of a place that is not on this day", () => {
    // "x" is not in today's Krossbooking list.
    expect(withArranged(["a", "x", "b", "c"], ["c", "a", "b"]).join("")).toBe(
      "cxab"
    );
    expect(withArranged(["a", "x"], ["n", "a"]).join("")).toBe("nxa");
    expect(withArranged([], ["b", "a"]).join("")).toBe("ba");
  });

  it("takes the newest order of each section", () => {
    const order = (list: string[], day: number) => ({
      ids: list,
      updated_at: `2026-01-0${day}T00:00:00.000Z`,
    });
    expect(
      mergeScheduleOrder(
        { own: order(["a", "b"], 2) },
        { own: order(["b", "a"], 1), krossbooking: order(["k"], 1) }
      )
    ).toEqual({ own: order(["a", "b"], 2), krossbooking: order(["k"], 1) });
  });

  it("ignores data that is not an order", () => {
    expect(mergeScheduleOrder(undefined, { own: "text" })).toBeUndefined();
    expect(
      mergeScheduleOrder({ own: { ids: [1, "a"], updated_at: "x" } })
    ).toEqual({ own: { ids: ["a"], updated_at: "x" } });
  });
});

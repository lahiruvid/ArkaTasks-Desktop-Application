import { expect, it } from "vitest";
import { filterByText } from "@/lib/search";

it("finds every typed word, without accents and capital letters", () => {
  const places = ["Casa Città · Owner One", "Loft Aurora · Owner Two"];
  const find = (typed: string) => filterByText(places, typed, (p) => p);
  expect(find("citta")).toEqual([places[0]]);
  expect(find("  OWNER  loft ")).toEqual([places[1]]);
  expect(find("")).toEqual(places);
  expect(find("villa")).toEqual([]);
});

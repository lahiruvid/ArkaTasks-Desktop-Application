// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { readPlaceSort, savePlaceSort, sortPlaces } from "@/lib/schedule-sort";
import type { Job, Property } from "@/types/database";

const places = [
  { id: "c", name: "Casa", address: "Via Roma 10", created_at: "2026-01-02" },
  { id: "b", name: "Bilo", created_at: "2026-01-03" },
  { id: "a", name: "Attico", address: "Via Roma 2", created_at: "2026-01-01" },
] as Property[];
const cleaners: Record<string, string[]> = { c: ["Zoe", "Anna"], a: ["Luca"] };
const jobOf = (id: string) =>
  cleaners[id] &&
  ({
    job_assignments: cleaners[id].map((employee_name) => ({ employee_name })),
  } as Job);

beforeEach(() => localStorage.clear());

it.each([
  ["name", ["a", "b", "c"]],
  ["address", ["a", "c", "b"]],
  ["cleaner", ["c", "a", "b"]],
  ["newest", ["b", "c", "a"]],
] as const)("sorts by %s", (sort, ids) => {
  expect(sortPlaces(places, sort, (id) => jobOf(id)).map((p) => p.id)).toEqual(
    ids
  );
});

it("remembers the choice, and starts with the name", () => {
  expect(readPlaceSort()).toBe("name");
  savePlaceSort("newest");
  expect(readPlaceSort()).toBe("newest");
  localStorage.setItem("arkatasks_schedule_sort", "nonsense");
  expect(readPlaceSort()).toBe("name");
});

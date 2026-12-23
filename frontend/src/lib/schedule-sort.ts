/** How the owner sorts his own places in the Schedule. */

import type { Job, Property } from "@/types/database";

export const SORT_OPTIONS = [
  { value: "name", label: "Place name" },
  { value: "address", label: "Address" },
  { value: "cleaner", label: "Assigned cleaner" },
  { value: "newest", label: "Newest added" },
] as const;

export type PlaceSort = (typeof SORT_OPTIONS)[number]["value"];

const SORT_KEY = "arkatasks_schedule_sort";

export const toPlaceSort = (value: string | null): PlaceSort =>
  SORT_OPTIONS.find((option) => option.value === value)?.value ?? "name";

export function readPlaceSort(): PlaceSort {
  try {
    return toPlaceSort(localStorage.getItem(SORT_KEY));
  } catch {
    return "name";
  }
}

export function savePlaceSort(sort: PlaceSort) {
  try {
    localStorage.setItem(SORT_KEY, sort);
  } catch {
    // The table is sorted anyway, only not the next time.
  }
}

const byName = (a: Property, b: Property) => a.name.localeCompare(b.name);

/** By a text, with the empty ones last. The same text: by name. */
const byText =
  (textOf: (place: Property) => string) => (a: Property, b: Property) =>
    Number(!textOf(a)) - Number(!textOf(b)) ||
    textOf(a).localeCompare(textOf(b), undefined, { numeric: true }) ||
    byName(a, b);

/** `jobOf` gives the active job of a place on the day. */
export function sortPlaces(
  places: Property[],
  sort: PlaceSort,
  jobOf: (placeId: string) => Job | undefined
): Property[] {
  const compare: Record<PlaceSort, (a: Property, b: Property) => number> = {
    name: byName,
    address: byText((p) => p.address ?? ""),
    cleaner: byText((p) =>
      (jobOf(p.id)?.job_assignments ?? [])
        .map((a) => a.employee_name)
        .sort((a, b) => a.localeCompare(b))
        .join(", ")
    ),
    newest: (a, b) =>
      (b.created_at ?? "").localeCompare(a.created_at ?? "") || byName(a, b),
  };
  return [...places].sort(compare[sort]);
}

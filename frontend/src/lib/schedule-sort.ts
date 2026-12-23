/** How the owner sorts the places in each section of the Schedule. */

import { checkInOrder, compareText } from "@/lib/job-day";
import { sortByOrder, type ScheduleSection } from "@/lib/place-order";
import type { Job, Property } from "@/types/database";

const LABELS = {
  name: "Place name",
  address: "Address",
  cleaner: "Assigned cleaner",
  newest: "Newest added",
  checkin: "Next check-in",
  mine: "My order",
};

export type PlaceSort = keyof typeof LABELS;

/** The choices of each section. The first one is used until the owner chooses. */
const CHOICES: Record<ScheduleSection, PlaceSort[]> = {
  krossbooking: ["checkin", "mine"],
  own: ["name", "address", "cleaner", "newest", "mine"],
};

const SORT_KEYS: Record<ScheduleSection, string> = {
  krossbooking: "arkatasks_krossbooking_sort",
  own: "arkatasks_schedule_sort",
};

export const sortOptions = (section: ScheduleSection) =>
  CHOICES[section].map((value) => ({ value, label: LABELS[value] }));

export const toPlaceSort = (
  section: ScheduleSection,
  value: string | null
): PlaceSort =>
  CHOICES[section].find((sort) => sort === value) ?? CHOICES[section][0];

export function readPlaceSort(section: ScheduleSection): PlaceSort {
  try {
    return toPlaceSort(section, localStorage.getItem(SORT_KEYS[section]));
  } catch {
    return CHOICES[section][0];
  }
}

export function savePlaceSort(section: ScheduleSection, sort: PlaceSort) {
  try {
    localStorage.setItem(SORT_KEYS[section], sort);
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

/** `jobOf` gives the job of a place on the day, `order` is the owner's own order. */
export function sortPlaces(
  places: Property[],
  sort: PlaceSort,
  {
    jobOf,
    order = [],
  }: {
    jobOf: (placeId: string) => Job | undefined;
    order?: readonly string[];
  }
): Property[] {
  if (sort === "mine") return sortByOrder(places, order);
  const compare: Record<
    Exclude<PlaceSort, "mine">,
    (a: Property, b: Property) => number
  > = {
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
    checkin: (a, b) =>
      compareText(checkInOrder(jobOf(a.id)), checkInOrder(jobOf(b.id))) ||
      byName(a, b),
  };
  return [...places].sort(compare[sort]);
}

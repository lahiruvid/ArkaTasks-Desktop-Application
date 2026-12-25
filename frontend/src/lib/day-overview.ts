/** Everything the dashboard shows for one day. Only reads; nothing here changes data. */

import { isJobDone, type CleanTaps } from "@/lib/day-progress";
import {
  checkInOrder,
  compareText,
  isAssigned,
  isFromKrossbooking,
  isKrossbookingPlace,
  jobsOnDay,
  bedProblem,
  isRemovedFrom,
  isSameDayCheckIn,
  type BedProblem,
} from "@/lib/job-day";
import { cleanersPay, ownerCosts, ownerTotal } from "@/lib/job-money";
import { dayText } from "@/lib/krossbooking-texts";
import type {
  Employee,
  Job,
  KrossbookingDetails,
  Property,
} from "@/types/database";

export type PlaceStatus = "not-started" | "no-cleaner" | "cleaned";

export type PlaceCleaner = { id: string; name: string; color: string };

export type PlaceDay = {
  key: string;
  propertyId: string;
  name: string;
  owner: string;
  singleBeds: number;
  doubleBeds: number;
  status: PlaceStatus;
  fromKrossbooking: boolean;
  cleaners: PlaceCleaner[];
  note: string;
  /** What Krossbooking says about the next guests. */
  krossbooking: KrossbookingDetails | null;
  /** The next guests come on this same day: clean it first. */
  sameDayCheckIn: boolean;
  /** Krossbooking took it off this day's list after a cleaner was assigned. */
  removedFromList: boolean;
  bedProblem: BedProblem | null;
  /** "23 Dec" when the cleaners come on another day than this one. Empty: on this day. */
  plannedFor: string;
};

export type Beds = { single: number; double: number; total: number };

export type DayOverview = {
  /** Scheduled jobs of the day with at least one cleaner, by place name. */
  jobs: Job[];
  /**
   * Every place of the day, with and without cleaners: first the ones where guests arrive on
   * the same day, by time, then the next check-in, then the places without one by name. A Krossbooking place is only here when a list has it.
   */
  places: PlaceDay[];
  /** Places that are cleaned on this day. */
  assigned: number;
  unassigned: number;
  cleaned: number;
  /** Beds in places that have a cleaner. */
  beds: Beds;
  /** Different cleaners who work that day. */
  cleaners: number;
  /** What the owners pay for the scheduled places, with the extras. As in the reports. */
  earn: number;
  /** Scheduled places without a price: `earn` is too low. */
  withoutPrice: string[];
  /** What the cleaners get for them. */
  pay: number;
};

const DEFAULT_COLOR = "#0d9488";

const sum = <T>(items: T[], value: (item: T) => number): number =>
  items.reduce((total, item) => total + value(item), 0);

function sumBeds(places: PlaceDay[]): Beds {
  const single = places.reduce((n, p) => n + p.singleBeds, 0);
  const double = places.reduce((n, p) => n + p.doubleBeds, 0);
  return { single, double, total: single + double };
}

export function dayOverview({
  dateKey,
  jobs,
  properties,
  employees,
  taps,
}: {
  dateKey: string;
  jobs: Job[];
  /** All places, archived ones too. */
  properties: Property[];
  employees: Employee[];
  taps: CleanTaps | null;
}): DayOverview {
  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const jobByPlace = jobsOnDay(jobs, dateKey, taps);

  const placeDay = (property: Property | undefined, job?: Job): PlaceDay => {
    const hasCleaners = !!job && isAssigned(job);
    const isDone = hasCleaners && isJobDone(job, taps);
    const beds = job ?? property;
    const fromKrossbooking = isFromKrossbooking(property, job, dateKey);
    return {
      key: property?.id ?? job?.property_id ?? "",
      propertyId: property?.id ?? job?.property_id ?? "",
      name: (hasCleaners && job.place_name) || property?.name || "",
      owner: hasCleaners ? job.owner_name : (property?.owner ?? ""),
      // The day's own bed counts: the owner can change them in the Schedule.
      singleBeds: Number(beds?.single_beds) || 0,
      doubleBeds: Number(beds?.double_beds) || 0,
      status: !hasCleaners ? "no-cleaner" : isDone ? "cleaned" : "not-started",
      fromKrossbooking,
      cleaners: !hasCleaners
        ? []
        : job.job_assignments.map((a) => {
            const employee = employeeById.get(a.employee_id) ?? a.employees;
            return {
              id: a.employee_id,
              name: employee?.name || a.employee_name,
              color: employee?.color_code || DEFAULT_COLOR,
            };
          }),
      note: hasCleaners ? (job.notes?.trim() ?? "") : "",
      // A job that left the list keeps its details, but they are not about this day.
      krossbooking: (fromKrossbooking && job?.krossbooking) || null,
      sameDayCheckIn: isSameDayCheckIn(job, dateKey),
      removedFromList: isRemovedFrom(job, dateKey),
      bedProblem: fromKrossbooking ? bedProblem(job, taps) : null,
      plannedFor: hasCleaners && job.date !== dateKey ? dayText(job.date) : "",
    };
  };

  const propertyById = new Map(properties.map((p) => [p.id, p]));
  const dayJobs = [...jobByPlace.values()]
    .filter((j) => isAssigned(j) && j.date === dateKey)
    .sort((a, b) => a.place_name.localeCompare(b.place_name));
  const isShown = (p: Property) => {
    const job = jobByPlace.get(p.id);
    // A scheduled job can belong to an archived place.
    if (p.archived) return !!job && isAssigned(job) && job.date === dateKey;
    return !isKrossbookingPlace(p) || isFromKrossbooking(p, job, dateKey);
  };
  const orderOf = (p: PlaceDay) => checkInOrder(jobByPlace.get(p.propertyId));
  const places = [
    ...properties.filter(isShown).map((p) => placeDay(p, jobByPlace.get(p.id))),
    ...dayJobs
      .filter((j) => !propertyById.has(j.property_id))
      .map((j) => placeDay(undefined, j)),
  ].sort(
    (a, b) =>
      Number(b.sameDayCheckIn) - Number(a.sameDayCheckIn) ||
      compareText(orderOf(a), orderOf(b)) ||
      a.name.localeCompare(b.name)
  );
  const scheduled = places.filter(
    (p) => p.status !== "no-cleaner" && !p.plannedFor
  );

  return {
    jobs: dayJobs,
    places,
    assigned: scheduled.length,
    unassigned: places.filter((p) => p.status === "no-cleaner").length,
    cleaned: scheduled.filter((p) => p.status === "cleaned").length,
    beds: sumBeds(scheduled),
    cleaners: new Set(
      dayJobs.flatMap((j) => j.job_assignments.map((a) => a.employee_id))
    ).size,
    earn: sum(dayJobs, (j) =>
      ownerTotal(ownerCosts(j, propertyById.get(j.property_id)))
    ),
    withoutPrice: dayJobs
      .filter((j) => !Number(j.charged_amount))
      .map((j) => j.place_name),
    pay: sum(dayJobs, cleanersPay),
  };
}

/** "Anna Maria Rossi" -> "AR", "Anna" -> "A". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

/** Black or white, whichever is easier to read on this #rrggbb colour. */
export function textColorOn(color: string): "#ffffff" | "#0f172a" {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return "#ffffff";
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contrast with white against contrast with slate-900 (luminance 0.009).
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.059
    ? "#ffffff"
    : "#0f172a";
}

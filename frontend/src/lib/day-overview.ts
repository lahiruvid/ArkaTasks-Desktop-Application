/** Everything the dashboard shows for one day. Only reads; nothing here changes data. */

import { isJobDone, type CleanTaps } from "@/lib/day-progress";
import { checkInText, isKrossbookingPlace } from "@/lib/krossbooking-places";
import type { Employee, Job, Property } from "@/types/database";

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
  /** For a place without a cleaner that has a check-in that day, from Krossbooking. */
  checkIn: string;
};

export type Beds = { single: number; double: number; total: number };

export type DayOverview = {
  /** Scheduled jobs of the day with at least one cleaner, by place name. */
  jobs: Job[];
  /**
   * Every place of the day, with and without cleaners: Krossbooking first, then the ones
   * that still need a cleaner for a check-in, then by name.
   */
  places: PlaceDay[];
  assigned: number;
  unassigned: number;
  cleaned: number;
  /** Beds in places that have a cleaner. */
  beds: Beds;
  /** Different cleaners who work that day. */
  cleaners: number;
  /** What the owners pay for the scheduled places. */
  earn: number;
  /** What the cleaners get for them. */
  pay: number;
};

const DEFAULT_COLOR = "#0d9488";

const sum = <T>(items: T[], value: (item: T) => number): number =>
  items.reduce((total, item) => total + (Number(value(item)) || 0), 0);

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
  /** All places, archived ones too: a scheduled job can belong to one. */
  properties: Property[];
  employees: Employee[];
  taps: CleanTaps | null;
}): DayOverview {
  const krossbookingFirst = (a: PlaceDay, b: PlaceDay) =>
    Number(b.fromKrossbooking) - Number(a.fromKrossbooking) ||
    Number(b.checkIn !== "") - Number(a.checkIn !== "") ||
    a.name.localeCompare(b.name);
  const propertyById = new Map(properties.map((p) => [p.id, p]));
  const employeeById = new Map(employees.map((e) => [e.id, e]));

  const dayJobs = jobs
    .filter(
      (j) =>
        j.date === dateKey &&
        j.status !== "cancelled" &&
        (j.job_assignments?.length ?? 0) > 0
    )
    .sort((a, b) => a.place_name.localeCompare(b.place_name));

  const scheduled = dayJobs.map((job): PlaceDay => {
    const property = propertyById.get(job.property_id);
    return {
      key: job.id,
      propertyId: job.property_id,
      name: job.place_name,
      owner: job.owner_name,
      // The day's own bed counts: the owner can change them in the Schedule.
      singleBeds: Number(job.single_beds) || 0,
      doubleBeds: Number(job.double_beds) || 0,
      status: isJobDone(job, taps) ? "cleaned" : "not-started",
      fromKrossbooking: !!property && isKrossbookingPlace(property),
      cleaners: job.job_assignments.map((a) => {
        const employee = employeeById.get(a.employee_id) ?? a.employees;
        return {
          id: a.employee_id,
          name: employee?.name || a.employee_name,
          color: employee?.color_code || DEFAULT_COLOR,
        };
      }),
      note: job.notes?.trim() ?? "",
      checkIn: "",
    };
  });

  const scheduledIds = new Set(dayJobs.map((j) => j.property_id));
  // Without a cleaner: cleared by the owner, or from Krossbooking and not planned yet. The
  // day's own bed counts stay, as in the Schedule.
  const waitingById = new Map(
    jobs
      .filter((j) => j.date === dateKey && !scheduledIds.has(j.property_id))
      .map((j) => [j.property_id, j])
  );
  const empty = properties
    .filter((p) => !p.archived && !scheduledIds.has(p.id))
    .map((p): PlaceDay => {
      const job = waitingById.get(p.id);
      return {
        key: p.id,
        propertyId: p.id,
        name: p.name,
        owner: p.owner,
        singleBeds: Number((job ?? p).single_beds) || 0,
        doubleBeds: Number((job ?? p).double_beds) || 0,
        status: "no-cleaner",
        fromKrossbooking: isKrossbookingPlace(p),
        cleaners: [],
        note: "",
        checkIn: job?.krossbooking ? checkInText(job.krossbooking) : "",
      };
    });

  return {
    jobs: dayJobs,
    places: [...scheduled, ...empty].sort(krossbookingFirst),
    assigned: scheduled.length,
    unassigned: empty.length,
    cleaned: scheduled.filter((p) => p.status === "cleaned").length,
    beds: sumBeds(scheduled),
    cleaners: new Set(
      dayJobs.flatMap((j) => j.job_assignments.map((a) => a.employee_id))
    ).size,
    earn: sum(dayJobs, (j) => j.charged_amount),
    pay: sum(dayJobs, (j) => j.employee_pay_amount ?? j.charged_amount),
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

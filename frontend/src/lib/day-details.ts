/**
 * The details of one day of a place: beds, pillows, prices and the note. A cleaning repeats what
 * its place has. When the place changes, the cleaning follows, except for what the owner has
 * set for that day alone.
 */

import {
  computeJobCostsFromProperty,
  nearlyEqualMoney,
  type JobCostOverride,
} from "@/lib/job-costs";
import { changedFields, newest } from "@/lib/field-times";
import { bedProblem } from "@/lib/job-day";
import { normalizeJob } from "@/lib/records";
import type { Job, Property } from "@/types/database";

const BEDS = [
  "single_beds",
  "double_beds",
  "pillow_covers_single",
  "pillow_covers_double",
] as const;
const PAY = ["owner_amount", "employee_pay_amount"] as const;
const EXTRAS = [
  "extra_pillows",
  "other_cost",
  "extra_sheet_cost",
  "single_sheet_cost",
  "double_sheet_cost",
  "pillow_cost",
] as const;
const NAMES = [...BEDS, ...PAY, ...EXTRAS] as const;

/** All fields of a place that its jobs have too. `bedsheet_cost` is from the first versions. */
export const REPEATED_BY_JOBS: readonly (keyof Property)[] = [
  "name",
  "owner",
  "size",
  ...NAMES,
  "bedsheet_cost",
];

/** What the owner can set for a day, by the names that a place has for it. */
export type DayDetails = Pick<Property, (typeof NAMES)[number]> & {
  notes: string;
};

const usualDetails = (place: Property): DayDetails => {
  const values = NAMES.map((name) => [name, place[name]]);
  return { ...(Object.fromEntries(values) as DayDetails), notes: "" };
};

/** A job has the pillow covers of all its beds together, a place has them for each bed. */
const coversPerBed = (covers: number, beds: number, usual: number): number =>
  beds > 0 ? Math.round(covers / beds) : usual;

/** What counts on a day. What the job does not have itself comes from its place. */
export function dayDetails(job: Job | undefined, place: Property): DayDetails {
  const usual = usualDetails(place);
  if (!job) return usual;
  return {
    single_beds: job.single_beds,
    double_beds: job.double_beds,
    pillow_covers_single: coversPerBed(
      job.pillow_covers_single,
      job.single_beds,
      usual.pillow_covers_single
    ),
    pillow_covers_double: coversPerBed(
      job.pillow_covers_double,
      job.double_beds,
      usual.pillow_covers_double
    ),
    owner_amount: job.charged_amount,
    employee_pay_amount: job.employee_pay_amount,
    extra_pillows: job.extra_pillows,
    other_cost: job.product_cost,
    extra_sheet_cost: job.extra_sheet_cost,
    single_sheet_cost: job.single_sheet_cost ?? usual.single_sheet_cost,
    double_sheet_cost: job.double_sheet_cost ?? usual.double_sheet_cost,
    pillow_cost: job.pillow_cost ?? usual.pillow_cost,
    notes: job.notes ?? "",
  };
}

/** A day that has no job yet: nobody cleans it. */
export const emptyJob = (place: Property, date: string): Job =>
  normalizeJob({
    property_id: place.id,
    date,
    status: "cancelled",
    place_name: place.name,
    owner_name: place.owner,
    place_size: place.size,
  });

/** The job with these details. From now on it has its own bed prices. */
export function withDetails(
  job: Job,
  details: DayDetails,
  place: Property
): Job {
  const { single_beds, double_beds } = details;
  return normalizeJob({
    ...job,
    ...computeJobCostsFromProperty(place, single_beds, double_beds, details),
    single_beds,
    double_beds,
    charged_amount: details.owner_amount,
    employee_pay_amount: details.employee_pay_amount,
    single_sheet_cost: details.single_sheet_cost,
    double_sheet_cost: details.double_sheet_cost,
    pillow_cost: details.pillow_cost,
    notes: details.notes,
  });
}

/** All extras of a day where the owner has changed one of them. */
function ownExtras(job: Job, place: Property): JobCostOverride | undefined {
  const day = dayDetails(job, place);
  if (EXTRAS.every((name) => nearlyEqualMoney(day[name], place[name])))
    return undefined;
  return {
    extra_pillows: job.extra_pillows,
    other_cost: job.product_cost,
    extra_sheet_cost: job.extra_sheet_cost,
    single_sheet_cost: job.single_sheet_cost,
    double_sheet_cost: job.double_sheet_cost,
    pillow_cost: job.pillow_cost,
  };
}

/**
 * A job from Krossbooking has the beds of its place until the owner sets its own ones, or until
 * a cleaner is assigned and the beds are enough for the guests.
 */
function hasBedsOfPlace(job: Job, place: Property): boolean {
  if (!job.krossbooking) return false;
  if (job.single_beds + job.double_beds === 0) return true;
  const isWaiting =
    job.job_assignments.length === 0 || bedProblem(job) === "too-few";
  return (
    isWaiting &&
    job.single_beds === place.single_beds &&
    job.double_beds === place.double_beds
  );
}

/** The job after its place was changed from `before` to `after`, at the time of `after`. */
export function followPlace(job: Job, before: Property, after: Property): Job {
  const day = dayDetails(job, before);
  const { single_beds, double_beds } = hasBedsOfPlace(job, before)
    ? after
    : job;
  const extras = ownExtras(job, before);
  const follow = (name: (typeof PAY)[number] | (typeof BEDS)[number]) =>
    nearlyEqualMoney(day[name], before[name]) ? after[name] : day[name];
  const followed = normalizeJob({
    ...job,
    ...computeJobCostsFromProperty(after, single_beds, double_beds, {
      ...extras,
      pillow_covers_single: follow("pillow_covers_single"),
      pillow_covers_double: follow("pillow_covers_double"),
    }),
    place_name: after.name,
    owner_name: after.owner,
    place_size: after.size || job.place_size || "",
    single_beds,
    double_beds,
    charged_amount: follow("owner_amount"),
    employee_pay_amount: follow("employee_pay_amount"),
    single_sheet_cost: extras?.single_sheet_cost,
    double_sheet_cost: extras?.double_sheet_cost,
    pillow_cost: extras?.pillow_cost,
  });
  if (changedFields(normalizeJob(job), followed).length === 0) return job;
  const followed_at = newest(job.followed_at ?? "", after.updated_at ?? "");
  return { ...followed, followed_at };
}

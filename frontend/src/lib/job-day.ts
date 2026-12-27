/**
 * Which job a place has on a day.
 *
 * `job.date` is the day it is cleaned, for cleaners, money and reports. A job from
 * Krossbooking can also be in the cleaning lists of other days (`listed_on`). It shows on
 * every one of them until it is cleaned, but it stays one job.
 */

import { isJobDone, type CleanTaps } from "@/lib/day-progress";
import type { Job, Property } from "@/types/database";

export const isKrossbookingPlace = (
  place: Pick<Property, "external_source">
): boolean => place.external_source === "krossbooking";

export const isAssigned = (job: Job): boolean =>
  job.status !== "cancelled" && job.job_assignments.length > 0;

/** Version 1.0.1 did not save the days of a list, only the job's own day. */
const listedDays = (job: Job): string[] =>
  job.krossbooking ? (job.krossbooking.listed_on ?? [job.date]) : [];

export const isListedOn = (job: Job, day: string): boolean =>
  listedDays(job).includes(day);

/** It has cleaners, but they come on another day than this one. */
export const isPlannedForAnotherDay = (job: Job, day: string): boolean =>
  isAssigned(job) && job.date !== day;

/** The last day this job can still change on. */
export const lastDayOf = (job: Job): string =>
  isAssigned(job)
    ? job.date
    : [job.date, ...listedDays(job)].reduce((a, b) => (a > b ? a : b));

/** Sorts by the next check-in: date, then time. No time comes last on its date. */
export function checkInOrder(job: Job | undefined): string {
  const details = job?.krossbooking;
  if (!details) return "~";
  const date = details.check_in_date ?? "";
  return date ? `${date} ${details.check_in_time ?? "~"}` : "~";
}

/** Plain order by character code: "~" always comes after digits. */
export const compareText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

/** Lower comes first. Null: the job has nothing to do with this day. */
function rankOnDay(
  job: Job,
  day: string,
  taps?: CleanTaps | null
): number | null {
  if (isAssigned(job) && job.date === day) return 0;
  if (isListedOn(job, day) && !isJobDone(job, taps)) return 1;
  // A cleared day, or beds and notes that were saved before there was a cleaner.
  return job.date === day ? 2 : null;
}

/** The job to show for each place on this day, by place id. */
export function jobsOnDay(
  jobs: Job[],
  day: string,
  taps?: CleanTaps | null
): Map<string, Job> {
  const best = new Map<string, { job: Job; rank: number }>();
  for (const job of jobs) {
    const rank = rankOnDay(job, day, taps);
    if (rank === null) continue;
    const other = best.get(job.property_id);
    const isBetter =
      !other ||
      rank < other.rank ||
      (rank === other.rank && checkInOrder(job) < checkInOrder(other.job));
    if (isBetter) best.set(job.property_id, { job, rank });
  }
  return new Map([...best].map(([placeId, { job }]) => [placeId, job]));
}

/** True when Krossbooking wants this place cleaned on this day. */
export function isFromKrossbooking(
  place: Pick<Property, "external_source"> | undefined,
  job: Job | undefined,
  day: string
): boolean {
  if (!job) return false;
  if (isListedOn(job, day)) return true;
  return (
    isAssigned(job) &&
    job.date === day &&
    (!!job.krossbooking || (!!place && isKrossbookingPlace(place)))
  );
}

/** A cleaner was assigned, and then the job went out of Krossbooking's list of this day. */
export const isRemovedFrom = (job: Job | undefined, day: string): boolean =>
  !!job?.krossbooking?.removed_from?.includes(day);

/** The next guests come on the day of the check-out: the most urgent cleaning. */
export const isSameDayCheckIn = (job: Job | undefined, day: string): boolean =>
  job?.krossbooking?.check_in_date === day &&
  job.krossbooking.same_day !== false &&
  !isRemovedFrom(job, day);

/** How many people the beds are for: two in a double bed, one in a single bed. */
export const sleeps = (beds: {
  single_beds: number;
  double_beds: number;
}): number => beds.double_beds * 2 + beds.single_beds;

/** How many guests come next. 0: nobody, not known, or not in Krossbooking any more. */
export const nextGuests = (job: Job): number =>
  isRemovedFrom(job, job.date) ? 0 : (job.krossbooking?.guests ?? 0);

export type BedProblem = "not-set" | "too-few";

/** Guests are coming, the place is not cleaned, and the beds are not right for them yet. */
export function bedProblem(
  job: Job | undefined,
  taps?: CleanTaps | null
): BedProblem | null {
  const guests = job ? nextGuests(job) : 0;
  if (!job || guests === 0 || isJobDone(job, taps)) return null;
  if (sleeps(job) === 0) return "not-set";
  return sleeps(job) < guests ? "too-few" : null;
}

/** The days to ask cleaner taps for: a job in today's list can have an earlier day. */
export const tapDates = (jobs: Job[], days: string[]): string[] => [
  ...new Set([
    ...days,
    ...jobs
      .filter((job) => days.some((day) => isListedOn(job, day)))
      .map((job) => job.date),
  ]),
];

/** For two jobs of one place and day: false only when they are for different guests. */
export function isSameCleaning(a: Job, b: Job): boolean {
  const checkInA = a.krossbooking?.check_in_date;
  const checkInB = b.krossbooking?.check_in_date;
  return !checkInA || !checkInB || checkInA === checkInB;
}

import type { Job } from "@/types/database";

/** One "I cleaned this place" tap: apartment and day, whoever tapped. */
export type CleanTaps = ReadonlySet<string>;

export const cleanTapKey = (propertyId: string, date: string) =>
  `${propertyId}|${date}`;

/**
 * A job is done when its status says so, or when a cleaner tapped "Mark cleaned"
 * for that place and day. Cleaner taps are stored in public.clean_outbox and do
 * not change Job.status, so the status alone would always show 0 done.
 */
export function isJobDone(
  job: Pick<Job, "status" | "property_id" | "date">,
  taps?: CleanTaps | null
): boolean {
  if (job.status === "cancelled") return false;
  return (
    job.status === "completed" ||
    !!taps?.has(cleanTapKey(job.property_id, job.date))
  );
}

export type DayProgress = { done: number; left: number; total: number };

/** Counts for one day's jobs. Cancelled jobs are left out. */
export function dayProgress(jobs: Job[], taps?: CleanTaps | null): DayProgress {
  const active = jobs.filter((j) => j.status !== "cancelled");
  const done = active.filter((j) => isJobDone(j, taps)).length;
  return { done, left: active.length - done, total: active.length };
}

/** Still-to-do jobs first, done jobs last. Keeps the given order inside each group. */
export function pendingFirst(jobs: Job[], taps?: CleanTaps | null): Job[] {
  return [
    ...jobs.filter((j) => !isJobDone(j, taps)),
    ...jobs.filter((j) => isJobDone(j, taps)),
  ];
}

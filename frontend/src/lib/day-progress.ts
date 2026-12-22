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

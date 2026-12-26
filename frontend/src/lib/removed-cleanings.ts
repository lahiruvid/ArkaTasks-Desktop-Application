/**
 * Cleanings that Krossbooking took off its list, for example because the guests stay longer.
 * They are out of the plan, and the owner sees them until he has confirmed them on one of his
 * computers. Their cleaners do not know it yet.
 */

import { format } from "date-fns";
import { cleaningDay } from "@/lib/cleaning-day";
import { readStoreSnapshot, saveAppData } from "@/lib/store";
import { parseLocalDate } from "@/lib/utils";
import type { AppData, Job, KrossbookingRemoval } from "@/types/database";

export type PlannedCleaner = { id: string; name: string; phone: string | null };

export type RemovedCleaning = {
  jobId: string;
  place: string;
  /** yyyy-MM-dd */
  day: string;
  cleaners: PlannedCleaner[];
};

const isUnseen = ({ krossbooking }: Job): boolean =>
  !!krossbooking?.removal && !krossbooking.removal.is_seen;

/**
 * From today on: on a day that is over there is nobody to tell any more. A place that the owner
 * has deleted for good is no news for him either.
 */
export function removedCleanings(
  data: Pick<AppData, "jobs" | "employees" | "properties">
): RemovedCleaning[] {
  const today = cleaningDay();
  const places = new Set(data.properties.map((place) => place.id));
  const employees = new Map(data.employees.map((e) => [e.id, e]));
  const cleanerOf = (job: Job, id: string): PlannedCleaner => {
    const employee = employees.get(id);
    const planned = job.job_assignments.find((a) => a.employee_id === id);
    return {
      id,
      name: employee?.name ?? planned?.employee_name ?? "Cleaner",
      phone: employee?.phone ?? null,
    };
  };
  return data.jobs
    .flatMap((job) => {
      const removal = job.krossbooking?.removal;
      const isNews =
        removal &&
        !removal.is_seen &&
        removal.day >= today &&
        places.has(job.property_id);
      return isNews
        ? [
            {
              jobId: job.id,
              place: job.place_name,
              day: removal.day,
              cleaners: removal.cleaners.map((id) => cleanerOf(job, id)),
            },
          ]
        : [];
    })
    .sort(
      (a, b) => a.day.localeCompare(b.day) || a.place.localeCompare(b.place)
    );
}

/** For all his computers: what Krossbooking says about a job has its own time. */
function changeRemovals(change: (job: Job) => Job) {
  const { jobs } = readStoreSnapshot();
  saveAppData({ jobs: jobs.map((job) => (isUnseen(job) ? change(job) : job)) });
}

/** The owner knows about these. A cleaning that comes back later has no cleaners any more. */
export const confirmRemovals = (jobIds: readonly string[]) =>
  changeRemovals((job) => {
    const { krossbooking } = job;
    if (!krossbooking?.removal || !jobIds.includes(job.id)) return job;
    const removal: KrossbookingRemoval = {
      ...krossbooking.removal,
      is_seen: true,
    };
    const changed_at = new Date().toISOString();
    return { ...job, krossbooking: { ...krossbooking, removal, changed_at } };
  });

/** It was cleaned before the guests decided to stay: it counts, and the cleaners get their pay. */
export const keepAsCleaned = (jobId: string) =>
  changeRemovals((job) => {
    const { krossbooking } = job;
    if (!krossbooking?.removal || job.id !== jobId) return job;
    const { removal, ...details } = krossbooking;
    const now = new Date().toISOString();
    return {
      ...job,
      status: "completed",
      updated_at: now,
      krossbooking: {
        ...details,
        listed_on: [...(details.listed_on ?? []), removal.day],
        changed_at: now,
      },
    };
  });

/** What the owner sends to a cleaner who was planned. */
export const notNeededMessage = (
  cleaner: string,
  { place, day }: RemovedCleaning,
  companyName: string
): string =>
  [
    `Hi ${cleaner},`,
    `the cleaning of ${place} on ${format(parseLocalDate(day), "EEEE, d MMMM")} is cancelled. You do not have to go there.`,
    companyName,
  ].join("\n\n");

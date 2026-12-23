/** Puts the rows of Krossbooking's cleaning lists into the owner's jobs. */

import { format, subDays } from "date-fns";
import { isAssigned } from "@/lib/job-day";
import {
  computeJobCostsFromProperty,
  normalizeJob,
  readStoreSnapshot,
  saveAppData,
} from "@/lib/store";
import { parseLocalDate } from "@/lib/utils";
import type { Job, KrossbookingDetails, Property } from "@/types/database";

/**
 * Older than any real edit. When a sync adds something that another device already has,
 * the other device's copy (cleaners, prices) wins the merge.
 */
export const ADDED_BY_SYNC = "2000-01-01T00:00:00.000Z";

/** One cleaning: a place and its next check-in, with every day whose list has it. */
export type ListedJob = {
  place: Property;
  checkInDate: string | null;
  days: string[];
  /** From the "Beds type" column, when its text is clear */
  beds: { single: number; double: number } | null;
  rowId: string;
  details: Pick<
    KrossbookingDetails,
    "check_in_time" | "check_out" | "guests" | "beds_type" | "notes"
  >;
};

export type SavedJobs = {
  added: number;
  changed: number;
  /** Jobs of version 1.0.1 that sat on the check-in day */
  moved: number;
};

const localDay = (iso: string): string | null => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : format(date, "yyyy-MM-dd");
};

/**
 * Version 1.0.1 put a job on the day the guests arrive. It belongs on the day of the list,
 * which was the day of that sync. A job that already has cleaners keeps its day.
 */
function moveOldJob(job: Job, others: Job[]): Job {
  const details = job.krossbooking;
  if (!details || details.check_in_date !== undefined) return job;
  const syncDay = localDay(details.changed_at) ?? job.date;
  const isTaken = others.some(
    (o) => o !== job && o.property_id === job.property_id && o.date === syncDay
  );
  const stays = isTaken || isAssigned(job) || job.status === "completed";
  return {
    ...job,
    date: stays ? job.date : syncDay,
    krossbooking: {
      ...details,
      check_in_date: job.date,
      listed_on: [syncDay],
      changed_at: new Date().toISOString(),
    },
  };
}

const dayBefore = (day: string) =>
  format(subDays(parseLocalDate(day), 1), "yyyy-MM-dd");

/** The job this row is about, if there is one already. */
function findJob(jobs: Job[], item: ListedJob): Job | undefined {
  const ofPlace = jobs.filter((j) => j.property_id === item.place.id);
  // Without a check-in, the list of the next day is about the same cleaning.
  const nearDays =
    item.checkInDate === null
      ? [dayBefore(item.days[0]), ...item.days]
      : item.days;
  const isOnListedDay = (j: Job) =>
    (j.krossbooking?.listed_on ?? []).some((day) => nearDays.includes(day));
  const sameCheckIn = ofPlace.filter(
    (j) =>
      item.checkInDate !== null &&
      j.krossbooking?.check_in_date === item.checkInDate
  );
  return (
    sameCheckIn.find(isAssigned) ??
    sameCheckIn[0] ??
    // Listed before without a next check-in: the same cleaning, now with a booking.
    ofPlace.find(
      (j) => j.krossbooking?.check_in_date === null && isOnListedDay(j)
    ) ??
    // Made by the owner for one of these days.
    ofPlace.find((j) => !j.krossbooking && item.days.includes(j.date))
  );
}

function newDetails(
  before: KrossbookingDetails | undefined,
  item: ListedJob,
  accountId: string
): Omit<KrossbookingDetails, "changed_at"> {
  return {
    ...item.details,
    check_in_date: item.checkInDate,
    listed_on: [
      ...new Set([...(before?.listed_on ?? []), ...item.days]),
    ].sort(),
    account_id: before?.account_id ?? accountId,
    row_id: before?.row_id ?? item.rowId,
  };
}

const isSame = (
  before: KrossbookingDetails | undefined,
  after: Omit<KrossbookingDetails, "changed_at">
): boolean =>
  !!before &&
  (Object.keys(after) as (keyof typeof after)[]).every(
    (key) => String(before[key]) === String(after[key])
  );

/** Sets the beds from the list, but only when nobody has set any. */
function withBeds(job: Job, item: ListedJob): Job {
  if (!item.beds || job.single_beds + job.double_beds > 0) return job;
  const { single, double } = item.beds;
  const costs = computeJobCostsFromProperty(item.place, single, double);
  return {
    ...job,
    single_beds: single,
    double_beds: double,
    linen_cost: costs.linen_cost,
    pillow_covers_single: costs.pillow_covers_single,
    pillow_covers_double: costs.pillow_covers_double,
  };
}

function newJob(jobs: Job[], item: ListedJob): Job {
  const { place } = item;
  const base = `j_${place.id}_${item.checkInDate ?? `d${item.days[0]}`}`;
  let id = base;
  for (let n = 2; jobs.some((j) => j.id === id); n++) id = `${base}_${n}`;
  return normalizeJob({
    id,
    property_id: place.id,
    date: item.days[0],
    status: "pending",
    ...computeJobCostsFromProperty(place, place.single_beds, place.double_beds),
    charged_amount: place.owner_amount,
    employee_pay_amount: place.employee_pay_amount,
    place_name: place.name,
    owner_name: place.owner,
    place_size: place.size,
    single_beds: place.single_beds,
    double_beds: place.double_beds,
    created_at: ADDED_BY_SYNC,
    updated_at: ADDED_BY_SYNC,
  });
}

/**
 * A guest changed the date: the list of a day has the place with another check-in now. The
 * old job leaves that day, unless the owner already planned it.
 */
function dropReplaced(
  jobs: Job[],
  items: ListedJob[],
  current: ReadonlySet<string>,
  accountId: string
): Job[] {
  const daysOf = new Map<string, Set<string>>();
  for (const item of items)
    daysOf.set(
      item.place.id,
      new Set([...(daysOf.get(item.place.id) ?? []), ...item.days])
    );
  return jobs.map((job) => {
    const details = job.krossbooking;
    const replacedOn = daysOf.get(job.property_id);
    if (!details?.listed_on || !replacedOn || current.has(job.id)) return job;
    const isOther = !!details.account_id && details.account_id !== accountId;
    if (isOther || isAssigned(job)) return job;
    const listed_on = details.listed_on.filter((day) => !replacedOn.has(day));
    if (listed_on.length === details.listed_on.length) return job;
    const changed_at = new Date().toISOString();
    return { ...job, krossbooking: { ...details, listed_on, changed_at } };
  });
}

/**
 * One job for each place and next check-in. A job that is already there only gets the new
 * details: its cleaners, status, prices, beds and note stay as they are.
 */
export function saveListedJobs(
  items: ListedJob[],
  accountId: string
): SavedJobs {
  const before = readStoreSnapshot().jobs;
  const result: SavedJobs = { added: 0, changed: 0, moved: 0 };
  let jobs = before.map((job) => {
    const upgraded = moveOldJob(job, before);
    if (upgraded.date !== job.date) result.moved += 1;
    return upgraded;
  });
  const current = new Set<string>();

  for (const item of items) {
    const existing = findJob(jobs, item);
    const job = withBeds(existing ?? newJob(jobs, item), item);
    const details = newDetails(existing?.krossbooking, item, accountId);
    const id = job.id;
    current.add(id);
    if (existing === job && isSame(existing.krossbooking, details)) continue;
    // Not updated_at: that would let this device undo a tick made on another one.
    const krossbooking = { ...details, changed_at: new Date().toISOString() };
    const next = { ...job, krossbooking };
    if (existing) {
      jobs = jobs.map((j) => (j.id === id ? next : j));
      result.changed += 1;
    } else {
      jobs.push(next);
      result.added += 1;
    }
  }

  jobs = dropReplaced(jobs, items, current, accountId);
  if (jobs.some((job, i) => job !== before[i])) saveAppData({ jobs });
  return result;
}

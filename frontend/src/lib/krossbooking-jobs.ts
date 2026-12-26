/** Puts the rooms that guests leave, as Krossbooking has them, into the owner's jobs. */

import { cleaningDay } from "@/lib/cleaning-day";
import { FIRST_ACCOUNT } from "@/lib/desktop";
import { computeJobCostsFromProperty } from "@/lib/job-costs";
import { isJobDone, type CleanTaps } from "@/lib/day-progress";
import { isAssigned, isKrossbookingPlace } from "@/lib/job-day";
import type { ListSource } from "@/lib/krossbooking-hotels";
import { normalizeJob } from "@/lib/records";
import { readStoreSnapshot, saveAppData } from "@/lib/store";
import type { Job, KrossbookingDetails, Property } from "@/types/database";

/**
 * Older than any real edit. When a sync adds something that another device already has,
 * the other device's copy (cleaners, prices) wins the merge.
 */
export const ADDED_BY_SYNC = "2000-01-01T00:00:00.000Z";

/** One cleaning: a place and the day its guests leave. */
export type ListedJob = {
  place: Property;
  /** yyyy-MM-dd */
  day: string;
  /** From the "Beds type" column, when its text is clear */
  beds: { single: number; double: number } | null;
  /** Empty when Krossbooking's list (CSV) does not have the room. */
  rowId: string;
  /** False: only the cleaning page has it, so times, beds and notes are not known. */
  isListed: boolean;
  details: Pick<
    KrossbookingDetails,
    | "check_in_date"
    | "check_in_time"
    | "next_unknown"
    | "check_out"
    | "guests"
    | "beds_type"
    | "notes"
    | "guests_leaving"
    | "same_day"
  >;
};

export type SavedJobs = {
  added: number;
  changed: number;
  /** Jobs of version 1.0.1 that sat on the check-in day */
  moved: number;
  /** Jobs that Krossbooking took off its list. The owner is told about each of them. */
  removed: number;
};

const localDay = (iso: string): string | null => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : cleaningDay(date);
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

/** Merging two places leaves an empty cancelled job behind, only as a record. */
const isRecord = ({ status, krossbooking }: Job): boolean =>
  status === "cancelled" &&
  krossbooking?.listed_on?.length === 0 &&
  !krossbooking.removal;

/**
 * The job this row is about, if there is one already. The day the guests leave decides: the
 * next check-in can change until then, and a place that is left again needs a new cleaning.
 */
function findJob(
  jobs: Job[],
  { place, day }: ListedJob,
  isTaken: (jobId: string) => boolean
): Job | undefined {
  const isListed = (j: Job) => !!j.krossbooking?.listed_on?.includes(day);
  // Before version 1.0.4 one job could be in the lists of several days.
  const isDoneBefore = (j: Job) => j.status === "completed" && j.date < day;
  const ofDay = jobs.filter(
    (j) =>
      j.property_id === place.id &&
      (isListed(j) || j.date === day) &&
      !isTaken(j.id) &&
      !isDoneBefore(j) &&
      !isRecord(j)
  );
  return (
    ofDay.find((j) => isListed(j) && isAssigned(j)) ??
    ofDay.find(isListed) ??
    ofDay.find(isAssigned) ??
    ofDay[0]
  );
}

/** What an earlier list said stays, as long as Krossbooking does not say something newer. */
function knownDetails(
  before: KrossbookingDetails | undefined,
  { details, day, isListed }: ListedJob
): ListedJob["details"] {
  if (!before) return details;
  const next = before.check_in_date ?? "";
  const isSameArrival = details.check_in_date === before.check_in_date;
  return {
    ...details,
    ...(!isListed && {
      check_out: details.check_out || before.check_out,
      beds_type: before.beds_type,
      notes: before.notes,
      ...(isSameArrival && {
        check_in_time: details.check_in_time ?? before.check_in_time,
        guests: details.guests ?? before.guests,
      }),
    }),
    // A check-in on this day would be on the cleaning page too, so it is an old one.
    ...(details.next_unknown &&
      next > day && {
        check_in_date: next,
        check_in_time: before.check_in_time,
        guests: before.guests,
        next_unknown: undefined,
      }),
  };
}

function newDetails(
  before: KrossbookingDetails | undefined,
  item: ListedJob,
  { accountId, hotelId }: ListSource
): Omit<KrossbookingDetails, "changed_at"> {
  return {
    ...knownDetails(before, item),
    listed_on: [...new Set([...(before?.listed_on ?? []), item.day])].sort(),
    account_id: before?.account_id ?? accountId,
    hotel_id: before?.hotel_id ?? hotelId,
    row_id: before?.row_id || item.rowId || undefined,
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
    // Newer than no beds, and older than the ones that the owner sets on any computer.
    details_at: job.details_at ?? ADDED_BY_SYNC,
  };
}

function newJob(jobs: Job[], item: ListedJob): Job {
  const { place } = item;
  const base = `j_${place.id}_d${item.day}`;
  let id = base;
  for (let n = 2; jobs.some((j) => j.id === id); n++) id = `${base}_${n}`;
  return normalizeJob({
    id,
    property_id: place.id,
    date: item.day,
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

/** An older version saved only the account. */
const isOfHotel = (
  { hotel_id, account_id = FIRST_ACCOUNT }: KrossbookingDetails,
  { accountId, hotelId }: ListSource
): boolean => (hotel_id ? hotel_id === hotelId : account_id === accountId);

/**
 * Before version 1.0.4 a place could have several jobs on one day, one for each next check-in.
 * Only one is about the guests who leave: the others leave that day, unless the owner planned
 * them.
 */
function dropReplaced(
  jobs: Job[],
  items: ListedJob[],
  current: ReadonlySet<string>,
  source: ListSource
): Job[] {
  const daysOf = new Map<string, Set<string>>();
  for (const item of items)
    daysOf.set(
      item.place.id,
      new Set([...(daysOf.get(item.place.id) ?? []), item.day])
    );
  return jobs.map((job) => {
    const details = job.krossbooking;
    const replacedOn = daysOf.get(job.property_id);
    if (!details?.listed_on || !replacedOn || current.has(job.id)) return job;
    if (!isOfHotel(details, source) || isAssigned(job)) return job;
    const listed_on = details.listed_on.filter((day) => !replacedOn.has(day));
    if (listed_on.length === details.listed_on.length) return job;
    const changed_at = new Date().toISOString();
    return { ...job, krossbooking: { ...details, listed_on, changed_at } };
  });
}

/**
 * Krossbooking has taken it off this day before, and it is in the plan all the same. Version
 * 1.0.6 kept such a job, and a computer that did not know it yet can have ticked it. A place
 * that the owner plans himself stays as he planned it.
 */
function isStillPlanned(job: Job, day: string, place: Property): boolean {
  if (!isAssigned(job) || job.date !== day) return false;
  const { removal, removed_from } = job.krossbooking ?? {};
  return removal
    ? removal.day === day && isKrossbookingPlace(place)
    : !!removed_from?.includes(day);
}

/** Somebody can be there already. Without `taps` nobody can tell, so today's jobs wait. */
const mayBeDone = (job: Job, taps: CleanTaps | null): boolean =>
  isJobDone(job, taps) ||
  (!taps && isAssigned(job) && job.date <= cleaningDay());

/**
 * Guests can stay longer, so a list can lose a job, also today. The job leaves the plan, and
 * the owner is told who was planned (`removed-cleanings.ts`). A cleaning that is done stays: the
 * cleaners get their pay. When two logins open one hotel, each of them only knows about the
 * jobs that it has listed itself.
 */
function removeUnlisted(
  jobs: Job[],
  listed: ReadonlyMap<string, string>,
  days: readonly string[],
  source: ListSource,
  taps: CleanTaps | null
): Job[] {
  const places = new Map(
    readStoreSnapshot().properties.map((place) => [place.id, place])
  );
  return jobs.map((job) => {
    const details = job.krossbooking;
    const place = places.get(job.property_id);
    if (!details?.listed_on || !place || place.archived) return job;
    if (!isOfHotel(details, source) || mayBeDone(job, taps)) return job;
    if (!source.isWholeHotel && details.account_id !== source.accountId)
      return job;
    const left = days.filter(
      (day) =>
        listed.get(job.id) !== day &&
        (details.listed_on?.includes(day) || isStillPlanned(job, day, place))
    );
    if (left.length === 0) return job;
    const now = new Date().toISOString();
    const isRemoved = left.includes(job.date);
    const cleaners = isAssigned(job)
      ? job.job_assignments.map((a) => a.employee_id)
      : [];
    return {
      ...job,
      // Its own time: here Krossbooking wins over every tick that was made before.
      ...(isRemoved &&
        cleaners.length > 0 && { status: "cancelled", updated_at: now }),
      krossbooking: {
        ...details,
        listed_on: details.listed_on.filter((day) => !left.includes(day)),
        ...(isRemoved && { removal: { day: job.date, cleaners } }),
        changed_at: now,
      },
    };
  });
}

/**
 * A job that is in the list again. Its cleaners come back with it, but not when the owner has
 * confirmed that it was gone: then they know that they do not have to come.
 */
function comeBack(job: Job): Job {
  const removal = job.krossbooking?.removal;
  return removal && removal.cleaners.length > 0 && !removal.is_seen
    ? { ...job, status: "pending", updated_at: new Date().toISOString() }
    : job;
}

/**
 * One job for each place and day. A job that is already there only gets the new details: its
 * cleaners, status, prices, beds and note stay as they are. `days`: from today on, with the
 * whole list of each in `items`. `taps`: what the cleaners have marked as cleaned. Null: not
 * known now.
 */
export function saveListedJobs(
  items: ListedJob[],
  source: ListSource,
  days: readonly string[],
  taps: CleanTaps | null
): SavedJobs {
  const before = readStoreSnapshot().jobs;
  const result: SavedJobs = { added: 0, changed: 0, moved: 0, removed: 0 };
  let jobs = before.map((job) => {
    const upgraded = moveOldJob(job, before);
    if (upgraded.date !== job.date) result.moved += 1;
    return upgraded;
  });
  const dayById = new Map<string, string>();

  // The earlier day first: it is the one that an older job of several days is about.
  const byDay = [...items].sort((a, b) => a.day.localeCompare(b.day));
  for (const item of byDay) {
    const existing = findJob(jobs, item, (id) => dayById.has(id));
    const job = withBeds(
      existing ? comeBack(existing) : newJob(jobs, item),
      item
    );
    const details = newDetails(existing?.krossbooking, item, source);
    const id = job.id;
    dayById.set(id, item.day);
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

  jobs = dropReplaced(jobs, items, new Set(dayById.keys()), source);
  const kept = jobs;
  jobs = removeUnlisted(jobs, dayById, days, source, taps);
  result.removed = jobs.filter(
    ({ krossbooking }, i) =>
      krossbooking?.removal &&
      krossbooking.removal !== kept[i].krossbooking?.removal
  ).length;
  if (jobs.some((job, i) => job !== before[i])) saveAppData({ jobs });
  return result;
}

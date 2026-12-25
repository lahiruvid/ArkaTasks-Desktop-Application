/**
 * Union-merge two AppData snapshots so devices accumulate data instead of
 * overwriting each other. Places/employees/owners/jobs are kept from both sides.
 *
 * Everything has its own time, and the newest wins on every device: each field of a place, an
 * employee, an owner and the settings (field-times.ts), the default plan of each place, and in
 * a job its cleaners with the status, its details, its note and what Krossbooking says.
 */
import { cleaningDay } from "@/lib/cleaning-day";
import { mergeCompanyNumbers } from "@/lib/company-numbers";
import { followPlace, REPEATED_BY_JOBS } from "@/lib/day-details";
import { mergeDeleted, withoutDeleted } from "@/lib/deleted-items";
import {
  changesOf,
  compareTimes,
  mergeFields,
  mergeRecords,
  newerIn,
  newest,
  readFieldTimes,
  timeOf,
  type Timed,
} from "@/lib/field-times";
import { isSameCleaning, lastDayOf } from "@/lib/job-day";
import { mergeHotels } from "@/lib/krossbooking-hotels";
import { mergeScheduleOrder } from "@/lib/place-order";
import { DATA_VERSION, normalizeProperty } from "@/lib/records";
import type {
  AppData,
  AppSettings,
  DefaultSchedule,
  Employee,
  Job,
  Owner,
  Property,
} from "@/types/database";

type Side = "a" | "b";

/** The preferred one first. It decides when both have the same time, or none. */
const inOrder = <T>(a: T, b: T, prefer: Side): [T, T] =>
  prefer === "a" ? [a, b] : [b, a];

/** The side with the later time. Null: the same time, or none on both. */
function newerSide(a: string | undefined, b: string | undefined): Side | null {
  const difference = compareTimes(a, b);
  return difference === 0 ? null : difference > 0 ? "a" : "b";
}

export function contentScore(data: AppData): number {
  return (
    (data.properties?.length ?? 0) +
    (data.employees?.length ?? 0) +
    (data.jobs?.length ?? 0)
  );
}

function num(v: number | undefined | null): number {
  if (v === undefined || v === null || Number.isNaN(Number(v))) return 0;
  return Number(v);
}

/** Prefer-side wins even for intentional 0 (LWW). */
function pickNum(
  primary: number | undefined | null,
  secondary: number | undefined | null
): number {
  if (
    primary !== undefined &&
    primary !== null &&
    !Number.isNaN(Number(primary))
  ) {
    return Number(primary);
  }
  return num(secondary);
}

/**
 * Pick which job copy wins schedule fields.
 * Newer updated_at wins (LWW). Tie → app-level prefer.
 * Completed only beats an older non-completed when timestamps are equal/missing.
 * Day-details cancelled placeholders (no assignees) never wipe an active remote schedule.
 */
function isDetailsPlaceholder(j: Job): boolean {
  return (
    j.status === "cancelled" && !(j.job_assignments && j.job_assignments.length)
  );
}

function jobPreferSide(a: Job, b: Job, prefer: Side): Side {
  const aPh = isDetailsPlaceholder(a);
  const bPh = isDetailsPlaceholder(b);
  if (aPh && !bPh && b.status !== "cancelled") return "b";
  if (bPh && !aPh && a.status !== "cancelled") return "a";

  const newer = newerSide(
    a.updated_at || a.created_at,
    b.updated_at || b.created_at
  );
  if (newer) return newer;

  // Same/missing time: completed wins over cancel/pending (don't lose finished work)
  if (a.status === "completed" && b.status !== "completed") return "a";
  if (b.status === "completed" && a.status !== "completed") return "b";
  // Nobody touched it. Whoever knew the newest change of its place has the right price.
  return newerSide(a.followed_at, b.followed_at) ?? prefer;
}

/** Details from Krossbooking have their own clock: the newest ones win. */
function newestKrossbooking(a: Job, b: Job): Job["krossbooking"] {
  if (!a.krossbooking || !b.krossbooking)
    return a.krossbooking ?? b.krossbooking;
  return a.krossbooking.changed_at >= b.krossbooking.changed_at
    ? a.krossbooking
    : b.krossbooking;
}

/** Beds, pillows, prices and names of a day. They belong together, so one side has them all. */
function detailsOf(job: Job, other: Job): Partial<Job> {
  return {
    place_name: job.place_name || other.place_name,
    owner_name: job.owner_name || other.owner_name,
    place_size: job.place_size || other.place_size || "",
    linen_cost: pickNum(job.linen_cost, other.linen_cost),
    product_cost: pickNum(job.product_cost, other.product_cost),
    charged_amount: pickNum(job.charged_amount, other.charged_amount),
    employee_pay_amount: pickNum(
      job.employee_pay_amount,
      other.employee_pay_amount
    ),
    single_beds: pickNum(job.single_beds, other.single_beds),
    double_beds: pickNum(job.double_beds, other.double_beds),
    pillow_covers_single: pickNum(
      job.pillow_covers_single,
      other.pillow_covers_single
    ),
    pillow_covers_double: pickNum(
      job.pillow_covers_double,
      other.pillow_covers_double
    ),
    extra_pillows: pickNum(job.extra_pillows, other.extra_pillows),
    extra_sheet_cost: pickNum(job.extra_sheet_cost, other.extra_sheet_cost),
    // LWW winner only — cleared/absent day rates must not resurrect from loser
    single_sheet_cost: job.single_sheet_cost,
    double_sheet_cost: job.double_sheet_cost,
    pillow_cost: job.pillow_cost,
    details_at: job.details_at,
    followed_at: job.followed_at,
  };
}

/**
 * Before version 1.0.7 a job had one time for everything. As soon as the other side knows when
 * the details or the note were changed, that time is for them too.
 */
const withTimes = (job: Job, other: Job): Job => ({
  ...job,
  details_at: job.details_at ?? (other.details_at && job.updated_at),
  notes_at: job.notes_at ?? (other.notes_at && job.updated_at),
});

function mergeJob(a: Job, b: Job, prefer: Side): Job {
  const side = jobPreferSide(a, b, prefer);
  const [primary, secondary] = inOrder(a, b, side);
  // A tick is not a change of the details, so it does not bring old ones back.
  const detailed = newerSide(a.details_at, b.details_at) ?? side;
  const noted = newerSide(a.notes_at, b.notes_at) ?? side;
  const [{ notes, notes_at }] = inOrder(a, b, noted);

  // Assignments are NOT unioned — untick / clear must stick.
  const assignments = [...(primary.job_assignments ?? [])];
  const krossbooking = newestKrossbooking(a, b);
  // The day of a job without cleaners comes from Krossbooking, so its newest details decide.
  const daySource =
    assignments.length === 0 && krossbooking
      ? a.krossbooking === krossbooking
        ? a
        : b
      : primary;

  return {
    ...secondary,
    ...primary,
    ...detailsOf(...inOrder(a, b, detailed)),
    id: primary.id,
    date: daySource.date,
    status: primary.status,
    // Cleared notes must stick
    notes: notes ?? null,
    notes_at,
    job_assignments: assignments,
    created_at: primary.created_at || secondary.created_at,
    updated_at:
      primary.updated_at ||
      secondary.updated_at ||
      primary.created_at ||
      secondary.created_at,
    hours_worked: primary.hours_worked ?? secondary.hours_worked,
    ...(krossbooking && { krossbooking }),
  };
}

/** Archived at the same time or without any time: safer than bringing it back. */
const isArchived = <T extends Timed & { archived?: boolean }>(
  a: T,
  b: T
): boolean => !!(newerIn("archived", a, b) ?? (a.archived ? a : b)).archived;

function mergeProperty(a: Property, b: Property, prefer: Side): Property {
  const [first, second] = inOrder(a, b, prefer);
  const merged = mergeRecords(first, second);
  return normalizeProperty({
    ...merged,
    archived: isArchived(a, b),
    name: merged.name || first.name || second.name,
    owner: merged.owner || first.owner || second.owner,
    // Empty: an older version did not know this size.
    size: merged.size || first.size || second.size,
    // Missing on purpose after the owner removed the Krossbooking account.
    external_source: (newerIn("external_source", first, second) ?? first)
      .external_source,
  });
}

function mergeEmployee(a: Employee, b: Employee, prefer: Side): Employee {
  const [first, second] = inOrder(a, b, prefer);
  const merged = mergeRecords(first, second);
  return {
    ...merged,
    archived: isArchived(a, b),
    name: merged.name || first.name || second.name,
  };
}

function mergeOwner(a: Owner, b: Owner, prefer: Side): Owner {
  return {
    ...mergeRecords(...inOrder(a, b, prefer)),
    // Each device makes its own id for an owner that it finds in a place.
    id: a.id < b.id ? a.id : b.id,
    archived: isArchived(a, b) || undefined,
  };
}

function mergeSettings(
  a: AppSettings,
  b: AppSettings,
  prefer: Side
): AppSettings {
  const [first, second] = inOrder(a, b, prefer);
  const merged = mergeRecords(first, second);
  const generation = Math.max(a.sync_generation ?? 0, b.sync_generation ?? 0);
  return {
    ...merged,
    company_name:
      merged.company_name || first.company_name || second.company_name,
    // Null: this device never knew one. Empty text: the owner removed it.
    phone_link:
      merged.phone_link ?? first.phone_link ?? second.phone_link ?? null,
    // Always keep the higher generation so a purge cannot be undone by merge
    sync_generation: generation || undefined,
  };
}

/** The newest default of each place. */
function mergeDefaultPlan(
  first: AppData,
  second: AppData
): Pick<AppData, "default_schedule" | "default_schedule_times"> {
  // An older version only knows whole plans, so nobody can tell which place is newer.
  if (!first.default_schedule_times && !second.default_schedule_times)
    return { default_schedule: { ...first.default_schedule } };
  const [mine, theirs] = [first, second].map((data) => ({
    fields: data.default_schedule ?? {},
    times: data.default_schedule_times ?? {},
  }));
  const { fields, times } = mergeFields(mine, theirs);
  const plan = Object.entries(fields).filter(([, ids]) => ids !== undefined);
  return {
    default_schedule: Object.fromEntries(plan) as DefaultSchedule,
    default_schedule_times: readFieldTimes(times),
  };
}

/** The records of both sides, one for each key. */
function mergeAll<T>(
  local: T[] | undefined,
  cloud: T[] | undefined,
  keyOf: (item: T) => string,
  merge: (a: T, b: T) => T
): Map<string, T> {
  const merged = new Map((local ?? []).map((item) => [keyOf(item), item]));
  for (const item of cloud ?? []) {
    const mine = merged.get(keyOf(item));
    merged.set(keyOf(item), mine ? merge(mine, item) : item);
  }
  return merged;
}

/** What one side did not know yet about a place or an employee. */
type News<T> = {
  before: T;
  /** The new values, each with its time and the first day (yyyy-MM-dd) that it is meant for */
  changes: { day: string; time: string; change: Partial<T> }[];
};

/** `fields`: what a job repeats. Everything else is no news for it. */
function newsFor<T extends Timed & { id: string }>(
  side: T[] | undefined,
  merged: ReadonlyMap<string, T>,
  fields: readonly string[]
): Map<string, News<T>> {
  const today = cleaningDay();
  const dayOf = (time: string): string => {
    const day = Date.parse(time) ? cleaningDay(new Date(time)) : today;
    return day < today ? day : today;
  };
  const news = new Map<string, News<T>>();
  for (const before of side ?? []) {
    const after = merged.get(before.id);
    if (!after || after === before) continue;
    const changes = Object.entries(changesOf(before, after))
      .filter(([field]) => fields.includes(field))
      .map(([field, value]) => {
        const time = timeOf(after, field);
        const change = { [field]: value } as Partial<T>;
        return { day: dayOf(time), time, change };
      });
    if (changes.length > 0) news.set(before.id, { before, changes });
  }
  return news;
}

/** The place or the employee as this job has to know it. Null: it knows everything. */
function newsOf<T extends Timed>(
  job: Job,
  { before, changes }: News<T>
): T | null {
  const lastDay = lastDayOf(job);
  const meant = changes.filter(({ day }) => day <= lastDay);
  if (meant.length === 0) return null;
  const updated_at = meant.map(({ time }) => time).reduce(newest);
  return Object.assign(
    { ...before, updated_at },
    ...meant.map(({ change }) => change)
  );
}

/**
 * The jobs of one side with the newest prices, beds and names. A device that has not seen a new
 * price yet still has the old one in all its jobs, also in the one it has just ticked. As on
 * the device that made the change, only the jobs from that day on get it.
 */
function upToDate(
  jobs: Job[],
  places: ReadonlyMap<string, News<Property>>,
  employees: ReadonlyMap<string, News<Employee>>
): Job[] {
  if (places.size + employees.size === 0) return jobs;
  return jobs.map((saved) => {
    const news = places.get(saved.property_id);
    const place = news && newsOf(saved, news);
    const job = place ? followPlace(saved, news.before, place) : saved;
    if (!job.job_assignments.some((a) => employees.has(a.employee_id)))
      return job;
    return {
      ...job,
      job_assignments: job.job_assignments.map((assigned) => {
        const employee = employees.get(assigned.employee_id);
        const renamed = employee && newsOf(job, employee);
        return renamed
          ? { ...assigned, employee_name: renamed.name }
          : assigned;
      }),
    };
  });
}

/**
 * Jobs are the same by id, or by place and day when only one side knows each of them. Jobs
 * that one side holds next to each other are never put together.
 */
function mergeJobs(
  local: Job[],
  cloud: Job[],
  merge: (mine: Job, theirs: Job) => Job
): Job[] {
  const merged = new Map(local.map((job) => [job.id, job]));
  const cloudIds = new Set(cloud.map((job) => job.id));
  const onlyLocal = new Map<string, Job[]>();
  for (const job of local) {
    if (cloudIds.has(job.id)) continue;
    const key = `${job.property_id}|${job.date}`;
    onlyLocal.set(key, [...(onlyLocal.get(key) ?? []), job]);
  }
  for (const job of cloud) {
    const twins = onlyLocal.get(`${job.property_id}|${job.date}`) ?? [];
    const twin = merged.has(job.id)
      ? undefined
      : twins.find((other) => isSameCleaning(other, job));
    const mine = merged.get(job.id) ?? twin;
    if (!mine) {
      merged.set(job.id, job);
      continue;
    }
    const result = merge(mine, job);
    if (twin) {
      twins.splice(twins.indexOf(twin), 1);
      merged.delete(twin.id);
    }
    merged.set(result.id, result);
  }
  return [...merged.values()];
}

const NO_SETTINGS: AppSettings = {
  company_name: "DClean",
  whatsapp: null,
  phone_link: null,
};

const idOf = ({ id }: { id: string }): string => id;
/** A place knows its owner only by the name. */
const ownerKey = ({ name }: Owner): string => name.trim().toLowerCase();

export function mergeAppData(
  local: AppData,
  cloud: AppData,
  prefer: "local" | "cloud" = "local"
): AppData {
  const preferred: Side = prefer === "local" ? "a" : "b";
  const places = mergeAll(local.properties, cloud.properties, idOf, (a, b) =>
    mergeProperty(a, b, preferred)
  );
  const employees = mergeAll(local.employees, cloud.employees, idOf, (a, b) =>
    mergeEmployee(a, b, preferred)
  );
  const owners = mergeAll(local.owners, cloud.owners, ownerKey, (a, b) =>
    mergeOwner(a, b, preferred)
  );

  const [localJobs, cloudJobs] = [local, cloud].map((side) =>
    upToDate(
      side.jobs ?? [],
      newsFor(side.properties, places, REPEATED_BY_JOBS),
      newsFor(side.employees, employees, ["name"])
    )
  );
  const isOld = ({ data_version = 1 }: AppData) => data_version < DATA_VERSION;
  const jobs = mergeJobs(localJobs, cloudJobs, (mine, theirs) =>
    mergeJob(
      isOld(local) ? withTimes(mine, theirs) : mine,
      isOld(cloud) ? withTimes(theirs, mine) : theirs,
      preferred
    )
  );

  const deleted = mergeDeleted(local.deleted, cloud.deleted);
  const schedule_order = mergeScheduleOrder(
    local.schedule_order,
    cloud.schedule_order
  );
  const krossbooking_hotels = mergeHotels(
    local.krossbooking_hotels,
    cloud.krossbooking_hotels
  );
  const company_numbers = mergeCompanyNumbers(
    local.company_numbers,
    cloud.company_numbers
  );
  const merged: AppData = {
    data_version: DATA_VERSION,
    properties: [...places.values()],
    employees: [...employees.values()],
    jobs,
    owners: [...owners.values()],
    ...mergeDefaultPlan(...inOrder(local, cloud, preferred)),
    settings: mergeSettings(
      local.settings ?? NO_SETTINGS,
      cloud.settings ?? NO_SETTINGS,
      preferred
    ),
    ...(schedule_order && { schedule_order }),
    ...(krossbooking_hotels && { krossbooking_hotels }),
    ...(company_numbers && { company_numbers }),
    ...(deleted && { deleted }),
  };
  return withoutDeleted(merged, deleted);
}

export function isMateriallyThinner(
  candidate: AppData,
  baseline: AppData
): boolean {
  const c = contentScore(candidate);
  const b = contentScore(baseline);
  if (b === 0) return false;
  if (c === 0) return true;
  const cJobs = candidate.jobs?.length ?? 0;
  const bJobs = baseline.jobs?.length ?? 0;
  if (c < b) return true;
  // Any job loss is material — do not let props/emps offset deleted jobs
  if (bJobs > 0 && cJobs < bJobs) return true;
  const cProps = candidate.properties?.length ?? 0;
  const bProps = baseline.properties?.length ?? 0;
  if (bProps > 0 && cProps < bProps) return true;
  const cEmps = candidate.employees?.length ?? 0;
  const bEmps = baseline.employees?.length ?? 0;
  if (bEmps > 0 && cEmps < bEmps) return true;
  return false;
}

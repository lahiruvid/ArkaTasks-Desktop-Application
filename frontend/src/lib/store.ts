import type {
  AppData,
  AppSettings,
  CompanyNumber,
  DefaultSchedule,
  Employee,
  Job,
  JobAssignment,
  Owner,
  Property,
} from "@/types/database";
import { saveLocalBackup } from "@/lib/backup";
import { cleaningDay } from "@/lib/cleaning-day";
import { mergeCompanyNumbers } from "@/lib/company-numbers";
import { isOnline } from "@/lib/connection";
import {
  dayDetails,
  emptyJob,
  followPlace,
  withDetails,
  type DayDetails,
} from "@/lib/day-details";
import { mergeDeleted, withoutDeleted } from "@/lib/deleted-items";
import { edited, readFieldTimes, timesAfter } from "@/lib/field-times";
import {
  bedProblem,
  isAssigned,
  isKrossbookingPlace,
  isListedOn,
  isPlannedForAnotherDay,
  jobsOnDay,
  lastDayOf,
} from "@/lib/job-day";
import {
  computeJobCostsFromProperty,
  jobHasDayRateOverrides,
  nearlyEqualMoney,
  type JobCostOverride,
} from "@/lib/job-costs";
import { mergeHotels } from "@/lib/krossbooking-hotels";
import { isMateriallyThinner } from "@/lib/merge-data";
import { mergeScheduleOrder, type ScheduleSection } from "@/lib/place-order";
import {
  createId,
  DATA_VERSION,
  DEFAULT_COMPANY_NAME,
  externalFields,
  normalizeDefaultSchedule,
  normalizeEmail,
  normalizeEmployee,
  normalizeJob,
  normalizeOwner,
  normalizeProperty,
  normalizeSettings,
} from "@/lib/records";
import { reportProblem } from "@/lib/report-problem";

const STORE_KEY = "dclean_v1";
const UPDATED_KEY = "dclean_v1_updated_at";
const LEGACY_KEYS = [
  "cleansync_properties_v2",
  "cleansync_properties",
  "cleansync_employees",
  "cleansync_jobs",
];

export const SYNC_EVENT = "dclean-sync";
export const LOCAL_WRITE_EVENT = "dclean-local-write";

let memory: AppData | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let suppressCloudPush = false;
let localUpdatedAt = 0;
/** Wall-clock of last user edit (not cloud apply) — sync uses this to protect ticks. */
let lastUserEditAt = 0;

function emptyData(): AppData {
  return {
    properties: [],
    employees: [],
    jobs: [],
    owners: [],
    default_schedule: {},
    settings: {
      company_name: DEFAULT_COMPANY_NAME,
      whatsapp: null,
      phone_link: null,
    },
  };
}

export function getSyncGeneration(data: AppData): number {
  return normalizeSettings(data.settings).sync_generation ?? 0;
}

type OptionalPart =
  | "data_version"
  | "default_schedule_times"
  | "schedule_order"
  | "krossbooking_hotels"
  | "company_numbers"
  | "deleted";

/** The parts that older data does not have. Only the ones with a value. */
export function optionalParts(
  data: Partial<Record<OptionalPart, unknown>>
): Pick<AppData, OptionalPart> {
  const default_schedule_times = readFieldTimes(data.default_schedule_times);
  const schedule_order = mergeScheduleOrder(data.schedule_order);
  const krossbooking_hotels = mergeHotels(data.krossbooking_hotels);
  const company_numbers = mergeCompanyNumbers(data.company_numbers);
  const deleted = mergeDeleted(data.deleted);
  const data_version = Number(data.data_version) || 0;
  return {
    ...(data_version && { data_version }),
    ...(default_schedule_times && { default_schedule_times }),
    ...(schedule_order && { schedule_order }),
    ...(krossbooking_hotels && { krossbooking_hotels }),
    ...(company_numbers && { company_numbers }),
    ...(deleted && { deleted }),
  };
}

function nowIso() {
  return new Date().toISOString();
}

function migrateLegacy(): AppData | null {
  if (typeof window === "undefined") return null;
  try {
    const props =
      localStorage.getItem("cleansync_properties_v2") ||
      localStorage.getItem("cleansync_properties");
    const emps = localStorage.getItem("cleansync_employees");
    const jobs = localStorage.getItem("cleansync_jobs");
    if (!props && !emps && !jobs) return null;

    const properties = props
      ? (JSON.parse(props) as Partial<Property>[]).map(normalizeProperty)
      : [];
    const employees = emps
      ? (JSON.parse(emps) as Partial<Employee>[]).map(normalizeEmployee)
      : [];
    const rawJobs = jobs ? (JSON.parse(jobs) as Partial<Job>[]) : [];
    const propMap = new Map(properties.map((p) => [p.id, p]));
    const empMap = new Map(employees.map((e) => [e.id, e]));

    const normalizedJobs = rawJobs.map((j) => {
      const prop = propMap.get(j.property_id ?? "");
      return normalizeJob({
        ...j,
        place_name: j.place_name || prop?.name || j.properties?.name,
        owner_name: j.owner_name || prop?.owner || j.properties?.owner,
        job_assignments: (j.job_assignments ?? []).map((a) => ({
          ...a,
          employee_name:
            a.employee_name ||
            empMap.get(a.employee_id)?.name ||
            a.employees?.name ||
            "Cleaner",
        })),
      });
    });

    return {
      properties,
      employees,
      jobs: normalizedJobs,
      owners: ownersFromProperties(properties),
      default_schedule: {},
      settings: normalizeSettings(undefined),
    };
  } catch {
    return null;
  }
}

function ownersFromProperties(properties: Property[]): Owner[] {
  const seen = new Set<string>();
  const list: Owner[] = [];
  for (const p of properties) {
    const name = p.owner.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ id: createId("o"), name, whatsapp: null });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

function mergeOwners(stored: Owner[], properties: Property[]): Owner[] {
  const byKey = new Map<string, Owner>();
  for (const o of stored) {
    const n = o.name.trim();
    if (!n) continue;
    byKey.set(n.toLowerCase(), normalizeOwner(o));
  }
  for (const p of properties) {
    const n = p.owner.trim();
    if (!n) continue;
    const key = n.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, { id: createId("o"), name: n, whatsapp: null });
    }
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function clearWriteTimer() {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
}

/** Drop in-memory cache so the next read picks up disk (other tabs / cloud). */
export function invalidateStoreCache() {
  memory = null;
  localUpdatedAt = 0;
}

function readStore(): AppData {
  if (memory) return memory;
  if (typeof window === "undefined") return emptyData();

  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppData;
      const properties = (parsed.properties ?? []).map(normalizeProperty);
      const owners = mergeOwners(
        (parsed.owners ?? []).map(normalizeOwner),
        properties
      );
      memory = {
        properties,
        employees: (parsed.employees ?? []).map(normalizeEmployee),
        jobs: (parsed.jobs ?? []).map(normalizeJob),
        owners,
        default_schedule: normalizeDefaultSchedule(parsed.default_schedule),
        settings: normalizeSettings(parsed.settings),
        ...optionalParts(parsed),
      };
      return memory;
    }

    const legacy = migrateLegacy();
    if (legacy) {
      memory = legacy;
      flushNow();
      for (const k of LEGACY_KEYS) localStorage.removeItem(k);
      return memory;
    }
  } catch (e) {
    reportProblem("data", "Data on this computer: not readable", e);
    // Preserve corrupt blob so it can be recovered / inspected
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) localStorage.setItem(`${STORE_KEY}_corrupt`, raw);
    } catch {
      /* ignore */
    }
  }

  memory = emptyData();
  return memory;
}

// Other browser tabs update localStorage — refresh our cache.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === STORE_KEY || e.key === UPDATED_KEY) {
      invalidateStoreCache();
      window.dispatchEvent(new Event(SYNC_EVENT));
    }
  });
  // Never lose the last keystroke on tab close / background
  window.addEventListener("pagehide", () => {
    if (writeTimer) {
      clearTimeout(writeTimer);
      writeTimer = null;
      flushNow();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && writeTimer) {
      clearTimeout(writeTimer);
      writeTimer = null;
      flushNow();
    }
  });
}

export function leanAppData(data: AppData): AppData {
  return {
    properties: data.properties.map((p) => ({
      id: p.id,
      owner: p.owner,
      name: p.name,
      size: p.size || "",
      beds: p.beds,
      single_beds: p.single_beds,
      double_beds: p.double_beds,
      pillow_covers_single: p.pillow_covers_single,
      pillow_covers_double: p.pillow_covers_double,
      extra_pillows: p.extra_pillows ?? 0,
      owner_amount: p.owner_amount,
      employee_pay_amount: p.employee_pay_amount,
      amount: p.owner_amount ?? p.amount,
      single_sheet_cost: p.single_sheet_cost,
      double_sheet_cost: p.double_sheet_cost,
      extra_sheet_cost: p.extra_sheet_cost ?? 0,
      pillow_cost: p.pillow_cost,
      extra_costs: (p.extra_costs ?? []).map((c) => ({
        id: c.id,
        label: c.label,
        amount: c.amount,
      })),
      other_cost: p.other_cost,
      bedsheet_cost: p.bedsheet_cost,
      product_cost: p.product_cost,
      archived: !!p.archived,
      created_at: p.created_at,
      updated_at: p.updated_at || p.created_at,
      field_times: p.field_times,
      ...externalFields(p),
    })),
    employees: data.employees.map((e) => ({
      id: e.id,
      name: e.name,
      phone: e.phone,
      email: e.email ?? null,
      color_code: e.color_code,
      archived: !!e.archived,
      created_at: e.created_at,
      updated_at: e.updated_at || e.created_at,
      field_times: e.field_times,
    })),
    jobs: data.jobs.map((j) => ({
      id: j.id,
      property_id: j.property_id,
      date: j.date,
      status: j.status,
      linen_cost: j.linen_cost,
      product_cost: j.product_cost,
      charged_amount: j.charged_amount,
      employee_pay_amount: j.employee_pay_amount,
      place_name: j.place_name,
      owner_name: j.owner_name,
      place_size: j.place_size || "",
      single_beds: j.single_beds,
      double_beds: j.double_beds,
      pillow_covers_single: j.pillow_covers_single,
      pillow_covers_double: j.pillow_covers_double,
      extra_pillows: j.extra_pillows ?? 0,
      extra_sheet_cost: j.extra_sheet_cost ?? 0,
      single_sheet_cost: j.single_sheet_cost,
      double_sheet_cost: j.double_sheet_cost,
      pillow_cost: j.pillow_cost,
      hours_worked: j.hours_worked,
      krossbooking: j.krossbooking,
      notes: j.notes || undefined,
      created_at: j.created_at,
      updated_at: j.updated_at || j.created_at,
      details_at: j.details_at,
      notes_at: j.notes_at,
      followed_at: j.followed_at,
      job_assignments: j.job_assignments.map((a) => ({
        id: a.id,
        job_id: j.id,
        employee_id: a.employee_id,
        employee_name: a.employee_name,
      })),
    })),
    owners: (data.owners ?? []).map((o) => ({
      id: o.id,
      name: o.name,
      whatsapp: o.whatsapp || null,
      archived: !!o.archived,
      updated_at: o.updated_at,
      field_times: o.field_times,
    })),
    default_schedule: normalizeDefaultSchedule(data.default_schedule),
    settings: normalizeSettings(data.settings),
    ...optionalParts(data),
  };
}

export function readStoreSnapshot(): AppData {
  return readStore();
}

export function getLocalUpdatedAt() {
  if (localUpdatedAt) return localUpdatedAt;
  if (typeof window === "undefined") return 0;
  const raw = localStorage.getItem(UPDATED_KEY);
  localUpdatedAt = raw ? Number(raw) || 0 : 0;
  return localUpdatedAt;
}

export function setLocalUpdatedAt(ts: number) {
  localUpdatedAt = ts;
  if (typeof window !== "undefined") {
    localStorage.setItem(UPDATED_KEY, String(ts));
  }
}

function dataContentScore(data: AppData): number {
  return (
    (data.properties?.length ?? 0) +
    (data.employees?.length ?? 0) +
    (data.jobs?.length ?? 0)
  );
}

/**
 * Apply cloud payload without re-uploading (avoids sync loops).
 * Never replaces local work data with an empty cloud payload.
 */
export function applyCloudData(
  data: AppData,
  updatedAt: number,
  opts?: {
    keepLocalSettings?: boolean;
    keepLocalOwners?: boolean;
    keepLocalSchedule?: boolean;
    /** Allow empty / thinner cloud to wipe local (almost never). */
    allowEmptyOverwrite?: boolean;
    allowShrink?: boolean;
  }
): boolean {
  // Persist in-flight edits first so we never drop unflushed local work.
  // Suppress push so the flush does not race a cloud upload mid-apply.
  suppressCloudPush = true;
  if (writeTimer) {
    clearWriteTimer();
    flushNow();
  }
  const local =
    memory ?? (typeof window !== "undefined" ? readStore() : emptyData());
  const incomingScore = dataContentScore(data);
  const localScore = dataContentScore(local);

  // HARD GUARD: empty cloud must never erase local places/jobs
  if (incomingScore === 0 && localScore > 0 && !opts?.allowEmptyOverwrite) {
    suppressCloudPush = false;
    void saveLocalBackup(leanAppData(local), "blocked-empty-cloud");
    return false;
  }

  // HARD GUARD: thinner non-empty payload must not erase richer local data. What the owner
  // deleted permanently on another device does not count.
  if (
    localScore > 0 &&
    isMateriallyThinner(data, withoutDeleted(local, data.deleted)) &&
    !opts?.allowShrink &&
    !opts?.allowEmptyOverwrite
  ) {
    suppressCloudPush = false;
    void saveLocalBackup(leanAppData(local), "blocked-thin-cloud");
    return false;
  }

  // Snapshot local before any cloud replace
  if (localScore > 0) {
    void saveLocalBackup(leanAppData(local), "before-cloud-apply");
  }
  const properties = (data.properties ?? []).map(normalizeProperty);
  const cloudOwners = (data.owners ?? []).map(normalizeOwner);
  const localOwners = (local.owners ?? []).map(normalizeOwner);
  const ownersBase = mergeOwners(
    mergeOwnerWhatsapp(
      opts?.keepLocalOwners ? localOwners : cloudOwners,
      opts?.keepLocalOwners ? cloudOwners : localOwners
    ),
    properties
  );

  const cloudSettings = normalizeSettings(data.settings);
  const localSettings = normalizeSettings(local.settings);
  memory = {
    properties,
    employees: (data.employees ?? []).map(normalizeEmployee),
    jobs: (data.jobs ?? []).map(normalizeJob),
    owners: ownersBase,
    default_schedule: opts?.keepLocalSchedule
      ? normalizeDefaultSchedule(local.default_schedule)
      : normalizeDefaultSchedule(data.default_schedule),
    settings: opts?.keepLocalSettings
      ? localSettings
      : normalizeSettings({
          ...cloudSettings,
          company_name:
            cloudSettings.company_name || localSettings.company_name,
          whatsapp:
            cloudSettings.whatsapp !== undefined
              ? cloudSettings.whatsapp
              : localSettings.whatsapp,
          phone_link: cloudSettings.phone_link,
          sync_generation:
            Math.max(
              cloudSettings.sync_generation ?? 0,
              localSettings.sync_generation ?? 0
            ) || undefined,
        }),
    ...optionalParts(data),
  };
  if (typeof window !== "undefined") {
    const lean = leanAppData(memory);
    localStorage.setItem(STORE_KEY, JSON.stringify(lean));
    setLocalUpdatedAt(updatedAt);
    void saveLocalBackup(lean, "after-cloud-apply");
    window.dispatchEvent(new Event(SYNC_EVENT));
  }
  suppressCloudPush = false;
  return true;
}

/** Full replace from backup / import. Never applies empty/thin over richer local. */
export function restoreAppData(
  backup: AppData,
  reason = "restore",
  opts?: { allowShrink?: boolean }
): boolean {
  if (!isOnline()) return false;
  const local = readStore();
  // A backup from before a permanent delete still has the place or the employee.
  const deleted = mergeDeleted(local.deleted, backup.deleted);
  const data = { ...withoutDeleted(backup, deleted), deleted };
  const incomingScore = dataContentScore(data);
  const localScore = dataContentScore(local);
  if (incomingScore === 0 && localScore > 0) {
    void saveLocalBackup(leanAppData(local), "blocked-empty-restore");
    return false;
  }
  if (
    localScore > 0 &&
    isMateriallyThinner(data, local) &&
    !opts?.allowShrink
  ) {
    void saveLocalBackup(leanAppData(local), "blocked-thin-restore");
    return false;
  }
  if (localScore > 0) {
    void saveLocalBackup(leanAppData(local), `before-${reason}`);
  }
  clearWriteTimer();
  const properties = (data.properties ?? []).map(normalizeProperty);
  memory = {
    properties,
    employees: (data.employees ?? []).map(normalizeEmployee),
    jobs: (data.jobs ?? []).map(normalizeJob),
    owners: mergeOwners((data.owners ?? []).map(normalizeOwner), properties),
    default_schedule: normalizeDefaultSchedule(data.default_schedule),
    settings: normalizeSettings(data.settings),
    ...optionalParts(data),
  };
  flushNow();
  void saveLocalBackup(leanAppData(memory), reason);
  return true;
}

/** Copy WhatsApp from local owners onto cloud owners with the same name when missing. */
function mergeOwnerWhatsapp(cloud: Owner[], local: Owner[]): Owner[] {
  const localByName = new Map(
    local.map((o) => [o.name.trim().toLowerCase(), o] as const)
  );
  const merged = cloud.map((o) => {
    // A time of its own: the owner has taken the number away.
    if (toDigits(o.whatsapp) || o.field_times?.whatsapp) return o;
    const loc = localByName.get(o.name.trim().toLowerCase());
    if (loc?.whatsapp) return normalizeOwner({ ...o, whatsapp: loc.whatsapp });
    return o;
  });
  // Keep local-only owners (with WhatsApp) that cloud dropped
  for (const loc of local) {
    const key = loc.name.trim().toLowerCase();
    if (!key) continue;
    if (!merged.some((o) => o.name.trim().toLowerCase() === key)) {
      merged.push(normalizeOwner(loc));
    }
  }
  return merged;
}

function toDigits(phone: string | null | undefined): string {
  return (phone ?? "").replace(/\D/g, "");
}

function scheduleWrite(data: AppData) {
  // The plan is view only now. The screens say so, this makes sure of it.
  if (!isOnline()) return;
  memory = { ...data, data_version: DATA_VERSION };
  if (typeof window === "undefined") return;
  // Mark dirty immediately so a cloud pull cannot overwrite in-memory edits
  // before the debounced flush writes localStorage.
  localUpdatedAt = Date.now();
  if (!suppressCloudPush) lastUserEditAt = localUpdatedAt;
  clearWriteTimer();
  // Always flush current `memory` — never a stale closed-over snapshot.
  writeTimer = setTimeout(() => {
    writeTimer = null;
    flushNow();
  }, 120);
}

/** True while a debounced local write has not flushed yet. */
export function hasPendingLocalWrite() {
  return writeTimer !== null;
}

/** Last time the user changed local data (ticks, forms, etc.). */
export function getLastUserEditAt() {
  return lastUserEditAt;
}

function flushNow() {
  if (typeof window === "undefined" || !memory) return;
  const lean = leanAppData(memory);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(lean));
    setLocalUpdatedAt(Date.now());
    void saveLocalBackup(lean, suppressCloudPush ? "sync-write" : "edit");
    window.dispatchEvent(new Event(SYNC_EVENT));
    if (!suppressCloudPush) {
      window.dispatchEvent(new Event(LOCAL_WRITE_EVENT));
    }
  } catch (e) {
    reportProblem("data", "Data on this computer: not saved", e);
    // Quota / private mode — still snapshot to IndexedDB when possible
    void saveLocalBackup(lean, "flush-failed-idb");
    window.dispatchEvent(new Event(SYNC_EVENT));
  }
}

/** Flush pending debounced write immediately (tab close / hide). */
export function flushPendingLocalWrite() {
  if (writeTimer) {
    clearWriteTimer();
    flushNow();
  }
}

export function getActiveProperties(): Property[] {
  return readStore()
    .properties.filter((p) => !p.archived)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** All places including archived (for past/today schedule display). */
export function getAllProperties(): Property[] {
  return [...readStore().properties].sort((a, b) =>
    a.name.localeCompare(b.name)
  );
}

export function getActiveEmployees(): Employee[] {
  return readStore()
    .employees.filter((e) => !e.archived)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** All employees including archived (for past/today schedule display). */
export function getAllEmployees(): Employee[] {
  return [...readStore().employees].sort((a, b) =>
    a.name.localeCompare(b.name)
  );
}

export function getAllJobs(): Job[] {
  return enrichJobs(readStore());
}

function enrichJobs(data: AppData): Job[] {
  const propMap = new Map(data.properties.map((p) => [p.id, p]));
  const empMap = new Map(data.employees.map((e) => [e.id, e]));

  return data.jobs.map((job) => {
    const prop = propMap.get(job.property_id);
    const assignments: JobAssignment[] = job.job_assignments.map((a) => {
      const emp = empMap.get(a.employee_id);
      return {
        ...a,
        employee_name: a.employee_name || emp?.name || "Cleaner",
        employees: emp
          ? emp
          : {
              id: a.employee_id,
              name: a.employee_name || "Cleaner",
              phone: null,
              color_code: "#64748b",
              archived: true,
            },
      };
    });

    return {
      ...job,
      place_name: job.place_name || prop?.name || "Place",
      owner_name: job.owner_name || prop?.owner || "",
      properties: prop
        ? prop
        : {
            id: job.property_id,
            owner: job.owner_name || "",
            name: job.place_name || "Place",
            size: "",
            beds: (job.single_beds || 0) + (job.double_beds || 0),
            single_beds: job.single_beds || 0,
            double_beds: job.double_beds || 0,
            pillow_covers_single:
              job.pillow_covers_single ?? (job.single_beds || 0),
            pillow_covers_double:
              job.pillow_covers_double ?? (job.double_beds || 0) * 2,
            extra_pillows: job.extra_pillows ?? 0,
            owner_amount: job.charged_amount,
            employee_pay_amount: job.employee_pay_amount ?? job.charged_amount,
            amount: job.charged_amount,
            single_sheet_cost: 0,
            double_sheet_cost: 0,
            extra_sheet_cost: job.extra_sheet_cost ?? 0,
            pillow_cost: 0,
            extra_costs: [],
            other_cost: job.product_cost,
            bedsheet_cost: job.linen_cost,
            product_cost: job.product_cost,
            archived: true,
          },
      job_assignments: assignments,
    };
  });
}

/** A new default plan, with the time of each place whose default is different now. */
function withDefaultSchedule(data: AppData, next: DefaultSchedule): AppData {
  return {
    ...data,
    default_schedule: next,
    default_schedule_times: timesAfter(
      data.default_schedule,
      next,
      data.default_schedule_times,
      nowIso()
    ),
  };
}

/** Writes the given parts of the data; the other parts stay as they are. */
export function saveAppData(
  patch: Partial<
    Pick<
      AppData,
      | "properties"
      | "jobs"
      | "default_schedule"
      | "krossbooking_hotels"
      | "company_numbers"
    >
  >
) {
  const saved = readStore();
  const data = patch.default_schedule
    ? withDefaultSchedule(saved, patch.default_schedule)
    : saved;
  scheduleWrite({
    ...data,
    ...(patch.properties && {
      properties: patch.properties.map(normalizeProperty),
    }),
    ...(patch.jobs && { jobs: patch.jobs.map(normalizeJob) }),
    ...(patch.krossbooking_hotels && {
      krossbooking_hotels: patch.krossbooking_hotels,
    }),
    ...(patch.company_numbers && { company_numbers: patch.company_numbers }),
  });
}

/** Saves the numbers of the company, without the empty rows. The same list changes nothing. */
export function saveCompanyNumbers(numbers: CompanyNumber[]) {
  const before = readStore().company_numbers?.list ?? [];
  const list = numbers
    .map(({ name, phone }) => ({ name: name.trim(), phone: phone.trim() }))
    .filter(({ phone }) => phone !== "");
  if (JSON.stringify(before) === JSON.stringify(list)) return;
  saveAppData({ company_numbers: { list, updated_at: nowIso() } });
}

/** Saves the order in which the owner arranged the places of one Schedule section. */
export function saveScheduleOrder(section: ScheduleSection, ids: string[]) {
  const data = readStore();
  scheduleWrite({
    ...data,
    schedule_order: {
      ...data.schedule_order,
      [section]: { ids, updated_at: nowIso() },
    },
  });
}

/** Takes out what the database has just deleted. Use `deletePermanently` for deleting. */
export function forgetDeleted(kind: "places" | "employees", id: string) {
  const data = readStore();
  const none = { places: [], employees: [] };
  const deleted = mergeDeleted(data.deleted, { ...none, [kind]: [id] });
  scheduleWrite({ ...withoutDeleted(data, deleted), deleted });
}

/** The job with this id, or else the one of the place on that day. */
function findJobIndex(
  jobs: Job[],
  propertyId: string,
  date: string,
  jobId?: string
): number {
  const byId = jobId ? jobs.findIndex((j) => j.id === jobId) : -1;
  return byId >= 0
    ? byId
    : jobs.findIndex((j) => j.property_id === propertyId && j.date === date);
}

export function upsertJobForPlace(args: {
  date: string;
  property: Property;
  employeeIds: string[];
  employees: Employee[];
  singleBeds?: number;
  doubleBeds?: number;
  /** The job on the screen. One from another day moves to `date`. */
  jobId?: string;
}) {
  const data = readStore();
  const { date, property, employeeIds, employees } = args;
  const existingIdx = findJobIndex(data.jobs, property.id, date, args.jobId);

  if (employeeIds.length === 0) {
    // Soft-clear: cancel but keep assignments/beds/notes for history & revive.
    // updated_at ensures cloud sync does not resurrect the old ticks.
    if (existingIdx >= 0 && data.jobs[existingIdx].date === date) {
      const existing = data.jobs[existingIdx];
      const next = [...data.jobs];
      next[existingIdx] = normalizeJob({
        ...existing,
        status: "cancelled",
        updated_at: nowIso(),
      });
      scheduleWrite({ ...data, jobs: next });
    }
    return;
  }

  const empMap = new Map(employees.map((e) => [e.id, e]));
  const existing = existingIdx >= 0 ? data.jobs[existingIdx] : null;
  const jobId = existing?.id ?? createId("j");
  const isHistorical = date < cleaningDay();

  const singleBeds =
    args.singleBeds !== undefined
      ? args.singleBeds
      : existing?.single_beds !== undefined && existingIdx >= 0
        ? existing.single_beds
        : property.single_beds;
  const doubleBeds =
    args.doubleBeds !== undefined
      ? args.doubleBeds
      : existing?.double_beds !== undefined && existingIdx >= 0
        ? existing.double_beds
        : property.double_beds;

  // Other beds than the ones that are saved: the owner typed them before he ticked.
  const saved = existing ?? property;
  const bedsChanged =
    saved.single_beds !== singleBeds || saved.double_beds !== doubleBeds;

  // Day-details rates lock linen/extras; plain ticks follow the property.
  const hasDayRates = jobHasDayRateOverrides(existing);
  const dayOverride: JobCostOverride | undefined = existing
    ? {
        extra_pillows: hasDayRates ? existing.extra_pillows : undefined,
        single_sheet_cost: existing.single_sheet_cost,
        double_sheet_cost: existing.double_sheet_cost,
        pillow_cost: existing.pillow_cost,
        extra_sheet_cost: hasDayRates ? existing.extra_sheet_cost : undefined,
        other_cost: hasDayRates ? existing.product_cost : undefined,
        pillow_covers_single:
          singleBeds > 0 && existing.single_beds === singleBeds
            ? Math.round(
                (existing.pillow_covers_single || 0) / Math.max(1, singleBeds)
              )
            : undefined,
        pillow_covers_double:
          doubleBeds > 0 && existing.double_beds === doubleBeds
            ? Math.round(
                (existing.pillow_covers_double || 0) / Math.max(1, doubleBeds)
              )
            : undefined,
      }
    : undefined;

  const costs = computeJobCostsFromProperty(
    property,
    singleBeds,
    doubleBeds,
    dayOverride
  );

  // Past days: keep cost/name snapshots unless beds change (or day rates exist).
  const keepHistoricalCosts =
    isHistorical && !!existing && !bedsChanged && !hasDayRates;
  const now = nowIso();

  const job: Job = normalizeJob({
    ...existing,
    id: jobId,
    property_id: property.id,
    date,
    // Re-assigning cleaners revives a cancelled day
    status:
      existing?.status === "cancelled"
        ? "pending"
        : (existing?.status ?? "pending"),
    linen_cost: keepHistoricalCosts ? existing.linen_cost : costs.linen_cost,
    product_cost: keepHistoricalCosts
      ? existing.product_cost
      : costs.product_cost,
    charged_amount:
      existing?.charged_amount ?? property.owner_amount ?? property.amount,
    employee_pay_amount:
      existing?.employee_pay_amount ??
      property.employee_pay_amount ??
      property.owner_amount ??
      property.amount,
    place_name:
      isHistorical && existing?.place_name
        ? existing.place_name
        : property.name,
    owner_name:
      isHistorical && existing?.owner_name
        ? existing.owner_name
        : property.owner,
    place_size: property.size || existing?.place_size || "",
    single_beds: singleBeds,
    double_beds: doubleBeds,
    pillow_covers_single: keepHistoricalCosts
      ? existing.pillow_covers_single
      : costs.pillow_covers_single,
    pillow_covers_double: keepHistoricalCosts
      ? existing.pillow_covers_double
      : costs.pillow_covers_double,
    extra_pillows: keepHistoricalCosts
      ? existing.extra_pillows
      : costs.extra_pillows,
    extra_sheet_cost: keepHistoricalCosts
      ? existing.extra_sheet_cost
      : costs.extra_sheet_cost,
    // Snapshot pillow rate so archived places / rate changes don't rewrite invoices
    pillow_cost:
      existing?.pillow_cost !== undefined
        ? existing.pillow_cost
        : Number(property.pillow_cost) || 0,
    job_assignments: employeeIds.map((employeeId) => ({
      id:
        existing?.job_assignments.find((a) => a.employee_id === employeeId)
          ?.id ?? createId("a"),
      job_id: jobId,
      employee_id: employeeId,
      employee_name:
        empMap.get(employeeId)?.name ||
        existing?.job_assignments.find((a) => a.employee_id === employeeId)
          ?.employee_name ||
        "Cleaner",
    })),
    updated_at: now,
    ...(bedsChanged && { details_at: now }),
  });

  const next = [...data.jobs];
  if (existingIdx >= 0) next[existingIdx] = job;
  else next.push(job);
  scheduleWrite({ ...data, jobs: next });
}

/** So old that every tick of another computer wins over it. */
const NEVER_TICKED = "1970-01-01T00:00:00.000Z";

/**
 * Saves what the owner has changed in the details of one day. A day without a job gets a
 * cancelled one, only to keep them. The cleaners have their own time (`updated_at`): saving a
 * price here must not undo a tick that was made on another computer.
 */
export function saveDayDetails(args: {
  date: string;
  property: Property;
  changes: Partial<DayDetails>;
  /** The job on the screen. It keeps its day. */
  jobId?: string;
}) {
  const { date, property } = args;
  const { notes, ...costs } = args.changes;
  const hasCosts = Object.keys(costs).length > 0;
  if (notes === undefined && !hasCosts) return;
  const data = readStore();
  const index = findJobIndex(data.jobs, property.id, date, args.jobId);
  const existing = index < 0 ? undefined : data.jobs[index];
  const details = { ...dayDetails(existing, property), ...args.changes };
  const now = nowIso();
  const job: Job = existing ?? {
    ...withDetails(emptyJob(property, date), details, property),
    updated_at: NEVER_TICKED,
  };
  const saved = normalizeJob({
    ...(hasCosts ? withDetails(job, details, property) : job),
    notes: details.notes,
    ...(hasCosts && { details_at: now }),
    ...(notes !== undefined && { notes_at: now }),
  });
  scheduleWrite({
    ...data,
    jobs: existing
      ? data.jobs.map((other) => (other === existing ? saved : other))
      : [...data.jobs, saved],
  });
}

export function updateJobStatus(
  jobId: string,
  status: "pending" | "completed" | "cancelled"
) {
  const data = readStore();
  const next = data.jobs.map((j) =>
    j.id === jobId ? normalizeJob({ ...j, status, updated_at: nowIso() }) : j
  );
  scheduleWrite({ ...data, jobs: next });
}

export function archiveProperty(id: string) {
  const data = readStore();
  const today = cleaningDay();
  // Past + today: keep jobs (reports + read-only calendar).
  // Tomorrow+: keep only if already ticked (has assignees); otherwise cancel.
  const jobs = data.jobs.map((j) => {
    if (j.property_id !== id || j.date <= today || j.status === "cancelled") {
      return j;
    }
    const ticked = (j.job_assignments ?? []).length > 0;
    if (ticked) return j;
    return normalizeJob({ ...j, status: "cancelled", updated_at: nowIso() });
  });
  const schedule = { ...normalizeDefaultSchedule(data.default_schedule) };
  delete schedule[id];
  scheduleWrite({
    ...withDefaultSchedule(data, schedule),
    properties: data.properties.map((p) =>
      p.id === id ? edited(p, { ...p, archived: true }) : p
    ),
    jobs,
  });
}

export function unarchiveProperty(id: string) {
  const data = readStore();
  scheduleWrite({
    ...data,
    properties: data.properties.map((p) =>
      p.id === id ? edited(p, { ...p, archived: false }) : p
    ),
  });
}

export function archiveEmployee(id: string) {
  const data = readStore();
  // Keep every existing assignment (past/today/future ticks) for reports +
  // read-only calendar. Unticked nights never listed them. Drop from the
  // default template so Apply default cannot re-add them.
  const schedule = { ...normalizeDefaultSchedule(data.default_schedule) };
  for (const [propId, ids] of Object.entries(schedule)) {
    schedule[propId] = ids.filter((empId) => empId !== id);
  }
  scheduleWrite({
    ...withDefaultSchedule(data, schedule),
    employees: data.employees.map((e) =>
      e.id === id ? edited(e, { ...e, archived: true }) : e
    ),
  });
}

export function unarchiveEmployee(id: string) {
  const data = readStore();
  scheduleWrite({
    ...data,
    employees: data.employees.map((e) =>
      e.id === id ? edited(e, { ...e, archived: false }) : e
    ),
  });
}

export function addProperty(property: Property) {
  const data = readStore();
  const next = normalizeProperty(property);
  const owners = mergeOwners(data.owners ?? [], [...data.properties, next]);
  scheduleWrite({
    ...data,
    properties: [...data.properties, next],
    owners,
  });
}

export function updateProperty(id: string, property: Property) {
  const data = readStore();
  const before = data.properties.find((p) => p.id === id);
  if (!before) return;
  const after = edited(
    before,
    normalizeProperty({
      // The edit form knows nothing about Krossbooking: keep the link it does not send.
      ...externalFields(before),
      ...property,
      id,
      created_at: before.created_at || property.created_at,
    })
  );
  if (after === before) return;
  const properties = data.properties.map((p) => (p === before ? after : p));
  const today = cleaningDay();
  scheduleWrite({
    ...data,
    properties,
    owners: mergeOwners(data.owners ?? [], properties),
    // Past reports stay as they are. Not updated_at: a new price is not a new tick.
    jobs: data.jobs.map((job) =>
      job.property_id === id && lastDayOf(job) >= today
        ? followPlace(job, before, after)
        : job
    ),
  });
}

export function getOwners(): Owner[] {
  const data = readStore();
  return mergeOwners(data.owners ?? [], data.properties).filter(
    (o) => !o.archived
  );
}

export function getDefaultSchedule(): DefaultSchedule {
  return normalizeDefaultSchedule(readStore().default_schedule);
}

export function hasDefaultSchedule(): boolean {
  // Any saved snapshot counts — including all places empty ([])
  return Object.keys(getDefaultSchedule()).length > 0;
}

/**
 * Snapshot this day’s ticks exactly (including empty / cleared places).
 * Returns how many places were stored in the default.
 */
export function saveDefaultScheduleFromDay(date: string): number {
  const data = readStore();
  const activeEmp = new Set(
    data.employees.filter((e) => !e.archived).map((e) => e.id)
  );
  const activeProps = data.properties.filter((p) => !p.archived);
  if (activeProps.length === 0) return 0;

  const jobByProp = new Map<string, (typeof data.jobs)[0]>();
  for (const job of data.jobs) {
    if (job.date !== date) continue;
    jobByProp.set(job.property_id, job);
  }

  const next: DefaultSchedule = {};
  for (const prop of activeProps) {
    const job = jobByProp.get(prop.id);
    if (!job && isKrossbookingPlace(prop)) {
      // Not in this day's list, so not on the screen: its default stays.
      next[prop.id] = data.default_schedule[prop.id] ?? [];
      continue;
    }
    if (!job || job.status === "cancelled") {
      next[prop.id] = [];
      continue;
    }
    const ids = (job.job_assignments ?? [])
      .map((a) => a.employee_id)
      .filter((id) => activeEmp.has(id));
    next[prop.id] = [...new Set(ids)];
  }
  // The owner has saved the whole plan as he sees it, not only what is different.
  scheduleWrite({
    ...data,
    default_schedule: next,
    default_schedule_times: { base: nowIso() },
  });
  return Object.keys(next).length;
}

/**
 * Replace the day’s schedule with a template (saved default or copied day).
 * Allows today and future; never rewrites past days.
 * Optional bedOverrides fills single/double beds from a source day.
 * Returns how many places were written.
 */
export function applyScheduleTemplateToDay(
  date: string,
  template: DefaultSchedule,
  opts?: {
    bedByProperty?: Record<string, { single: number; double: number }>;
  }
): number {
  const data = readStore();
  // Never rewrite past history
  if (date < cleaningDay()) return 0;
  const normalized = normalizeDefaultSchedule(template);
  if (Object.keys(normalized).length === 0) return 0;

  const employees = data.employees.filter((e) => !e.archived);
  const allEmpMap = new Map(data.employees.map((e) => [e.id, e]));
  const empMap = new Map(employees.map((e) => [e.id, e]));
  const activeEmpIds = new Set(employees.map((e) => e.id));
  const archivedEmpIds = new Set(
    data.employees.filter((e) => e.archived).map((e) => e.id)
  );
  const properties = data.properties.filter((p) => !p.archived);
  const propMap = new Map(properties.map((p) => [p.id, p]));
  const bedByProperty = opts?.bedByProperty ?? {};

  const archivedAssigneesOn = (
    job: (typeof data.jobs)[0] | null | undefined
  ) => [
    ...new Set(
      (job?.job_assignments ?? [])
        .map((a) => a.employee_id)
        .filter((id) => archivedEmpIds.has(id))
    ),
  ];

  // Exact apply: every active place gets template assignees (or clear if missing/empty)
  const plan = new Map<string, string[]>();
  for (const p of properties) {
    const raw = normalized[p.id];
    plan.set(p.id, raw ? raw.filter((id) => activeEmpIds.has(id)) : []);
  }

  const jobs = [...data.jobs];
  const jobByPlace = jobsOnDay(jobs, date);
  let written = 0;

  for (const [propertyId, templateIds] of plan) {
    const property = propMap.get(propertyId);
    if (!property) continue;

    const existing = jobByPlace.get(propertyId) ?? null;
    const existingIdx = existing ? jobs.indexOf(existing) : -1;
    // Krossbooking decides on which days its places need cleaning.
    const notListed =
      isKrossbookingPlace(property) &&
      !(existing && (isAssigned(existing) || isListedOn(existing, date)));
    if (notListed || (existing && isPlannedForAnotherDay(existing, date)))
      continue;
    // Soft-cleared days must not resurrect archived cleaners from leftover assignments
    const keepArchived =
      existing && existing.status !== "cancelled"
        ? archivedAssigneesOn(existing)
        : [];
    const employeeIds = [...new Set([...templateIds, ...keepArchived])];

    if (employeeIds.length === 0) {
      // Clear place — soft-cancel if a job exists; skip if already empty
      if (existingIdx >= 0 && existing && existing.status !== "cancelled") {
        jobs[existingIdx] = normalizeJob({
          ...existing,
          status: "cancelled",
          updated_at: nowIso(),
        });
        written += 1;
      } else if (
        existingIdx >= 0 &&
        existing &&
        existing.status === "cancelled"
      ) {
        written += 1;
      } else {
        written += 1;
      }
      continue;
    }

    const jobId = existing?.id ?? createId("j");
    // The beds of a Krossbooking job depend on its guests, not on another day.
    const bedOverride = existing?.krossbooking
      ? undefined
      : bedByProperty[propertyId];
    const singleBeds =
      bedOverride?.single !== undefined
        ? bedOverride.single
        : existing?.single_beds !== undefined
          ? existing.single_beds
          : property.single_beds;
    const doubleBeds =
      bedOverride?.double !== undefined
        ? bedOverride.double
        : existing?.double_beds !== undefined
          ? existing.double_beds
          : property.double_beds;
    const hasDayRates = jobHasDayRateOverrides(existing);
    const costs = computeJobCostsFromProperty(
      property,
      singleBeds,
      doubleBeds,
      existing
        ? {
            extra_pillows: hasDayRates ? existing.extra_pillows : undefined,
            single_sheet_cost: existing.single_sheet_cost,
            double_sheet_cost: existing.double_sheet_cost,
            pillow_cost: existing.pillow_cost,
            extra_sheet_cost: hasDayRates
              ? existing.extra_sheet_cost
              : undefined,
            other_cost: hasDayRates ? existing.product_cost : undefined,
            pillow_covers_single:
              singleBeds > 0
                ? Math.round(
                    (existing.pillow_covers_single || 0) /
                      Math.max(1, singleBeds)
                  )
                : undefined,
            pillow_covers_double:
              doubleBeds > 0
                ? Math.round(
                    (existing.pillow_covers_double || 0) /
                      Math.max(1, doubleBeds)
                  )
                : undefined,
          }
        : undefined
    );

    const usual = existing ?? property;
    const hasOtherBeds =
      usual.single_beds !== singleBeds || usual.double_beds !== doubleBeds;
    const now = nowIso();
    const job = normalizeJob({
      ...existing,
      id: jobId,
      property_id: property.id,
      date,
      status: "pending",
      linen_cost: costs.linen_cost,
      product_cost: costs.product_cost,
      charged_amount:
        existing?.charged_amount ?? property.owner_amount ?? property.amount,
      employee_pay_amount:
        existing?.employee_pay_amount ??
        property.employee_pay_amount ??
        property.owner_amount ??
        property.amount,
      place_name: property.name,
      owner_name: property.owner,
      place_size: property.size || existing?.place_size || "",
      single_beds: singleBeds,
      double_beds: doubleBeds,
      pillow_covers_single: costs.pillow_covers_single,
      pillow_covers_double: costs.pillow_covers_double,
      extra_pillows: costs.extra_pillows,
      extra_sheet_cost: costs.extra_sheet_cost,
      pillow_cost:
        existing?.pillow_cost !== undefined
          ? existing.pillow_cost
          : Number(property.pillow_cost) || 0,
      job_assignments: employeeIds.map((employeeId) => ({
        id:
          existing?.job_assignments.find((a) => a.employee_id === employeeId)
            ?.id ?? createId("a"),
        job_id: jobId,
        employee_id: employeeId,
        employee_name:
          empMap.get(employeeId)?.name ||
          allEmpMap.get(employeeId)?.name ||
          existing?.job_assignments.find((a) => a.employee_id === employeeId)
            ?.employee_name ||
          "Cleaner",
      })),
      updated_at: now,
      ...(hasOtherBeds && { details_at: now }),
    });

    if (existingIdx >= 0) jobs[existingIdx] = job;
    else jobs.push(job);
    written += 1;
  }

  scheduleWrite({ ...data, jobs });
  return written;
}

/** Apply the saved default template onto a day (today or future). */
export function applyDefaultScheduleToDay(date: string): number {
  return applyScheduleTemplateToDay(date, getDefaultSchedule());
}

/**
 * Copy ticks + beds from any source day onto the target day (today or future).
 * Fills the target schedule fields to match the source layout.
 */
export function copyScheduleFromDayToDay(
  sourceDate: string,
  targetDate: string
): number {
  if (sourceDate === targetDate) return 0;
  if (targetDate < cleaningDay()) return 0;

  const data = readStore();
  const activeEmp = new Set(
    data.employees.filter((e) => !e.archived).map((e) => e.id)
  );
  const activeProps = data.properties.filter((p) => !p.archived);
  if (activeProps.length === 0) return 0;

  const jobByProp = new Map<string, (typeof data.jobs)[0]>();
  for (const job of data.jobs) {
    if (job.date !== sourceDate) continue;
    jobByProp.set(job.property_id, job);
  }

  const template: DefaultSchedule = {};
  const bedByProperty: Record<string, { single: number; double: number }> = {};
  for (const prop of activeProps) {
    const job = jobByProp.get(prop.id);
    if (!job || job.status === "cancelled") {
      template[prop.id] = [];
      continue;
    }
    template[prop.id] = [
      ...new Set(
        (job.job_assignments ?? [])
          .map((a) => a.employee_id)
          .filter((id) => activeEmp.has(id))
      ),
    ];
    bedByProperty[prop.id] = {
      single: Number(job.single_beds) || 0,
      double: Number(job.double_beds) || 0,
    };
  }

  return applyScheduleTemplateToDay(targetDate, template, { bedByProperty });
}

export function addOwner(name: string, whatsapp?: string) {
  const trimmed = name.trim();
  if (!trimmed) return false;
  const data = readStore();
  const exists = (data.owners ?? []).some(
    (o) => o.name.toLowerCase() === trimmed.toLowerCase()
  );
  if (exists) return false;
  const owner = normalizeOwner({
    name: trimmed,
    whatsapp,
    updated_at: nowIso(),
  });
  scheduleWrite({
    ...data,
    owners: mergeOwners([...(data.owners ?? []), owner], data.properties),
  });
  return true;
}

export function updateOwnerWhatsapp(id: string, whatsapp: string) {
  const data = readStore();
  const owners = (data.owners ?? []).map((o) =>
    o.id === id ? edited(o, normalizeOwner({ ...o, whatsapp })) : o
  );
  scheduleWrite({ ...data, owners });
}

/** Soft-remove an owner only if no active property still uses that name. */
export function removeOwner(id: string): { ok: boolean; reason?: string } {
  const data = readStore();
  const owner = (data.owners ?? []).find((o) => o.id === id);
  if (!owner) return { ok: false, reason: "missing" };
  const inUse = data.properties.some(
    (p) =>
      !p.archived &&
      p.owner.trim().toLowerCase() === owner.name.trim().toLowerCase()
  );
  if (inUse) {
    return { ok: false, reason: "in_use" };
  }
  scheduleWrite({
    ...data,
    owners: (data.owners ?? []).map((o) =>
      o.id === id ? edited(o, normalizeOwner({ ...o, archived: true })) : o
    ),
  });
  return { ok: true };
}

export function addEmployee(employee: Employee) {
  const data = readStore();
  scheduleWrite({
    ...data,
    employees: [...data.employees, normalizeEmployee(employee)],
  });
}

export function updateEmployee(
  id: string,
  patch: Partial<Pick<Employee, "name" | "phone" | "email" | "color_code">>
) {
  const data = readStore();
  const nextName = patch.name !== undefined ? patch.name.trim() : undefined;
  const employees = data.employees.map((e) =>
    e.id === id
      ? edited(
          e,
          normalizeEmployee({
            ...e,
            ...patch,
            name: nextName !== undefined ? nextName : e.name,
            phone:
              patch.phone !== undefined ? patch.phone?.trim() || null : e.phone,
            email:
              patch.email !== undefined ? normalizeEmail(patch.email) : e.email,
          })
        )
      : e
  );
  const today = cleaningDay();
  const jobs =
    nextName !== undefined
      ? data.jobs.map((j) => {
          // Keep historical report names; only refresh today and future
          if (j.date < today) return j;
          return {
            ...j,
            job_assignments: j.job_assignments.map((a) =>
              a.employee_id === id ? { ...a, employee_name: nextName } : a
            ),
          };
        })
      : data.jobs;
  scheduleWrite({ ...data, employees, jobs });
}

export function getSettings(): AppSettings {
  return normalizeSettings(readStore().settings);
}

export function saveSettings(settings: Partial<AppSettings>) {
  const data = readStore();
  const before = normalizeSettings(data.settings);
  const next = edited(before, normalizeSettings({ ...before, ...settings }));
  scheduleWrite({ ...data, settings: next });
  return next;
}

/** Every record in the shape that this version uses, whatever version has saved it. */

import { readFieldTimes, type Timed } from "@/lib/field-times";
import { toPropertySize } from "@/lib/property-sizes";
import type {
  AppSettings,
  DefaultSchedule,
  Employee,
  Job,
  Owner,
  Property,
  PropertyCostItem,
} from "@/types/database";

/** 2, since version 1.0.7: a job says when its details and its note were changed. */
export const DATA_VERSION = 2;

export const DEFAULT_COMPANY_NAME = "DClean";

/** A new id. The random part is for two records of the same millisecond. */
export function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** When the record was made and changed. Older data has fewer of these. */
function savedTimes({ created_at, updated_at, field_times }: Timed): Timed {
  const changed = updated_at || created_at;
  const times = readFieldTimes(field_times);
  return {
    ...(created_at && { created_at }),
    ...(changed && { updated_at: changed }),
    ...(times && { field_times: times }),
  };
}

export function normalizeSettings(raw: unknown): AppSettings {
  const s = (raw ?? {}) as Partial<AppSettings>;
  const name = String(s.company_name ?? "").trim();
  const wa = String(s.whatsapp ?? "").trim();
  const genRaw = Number(s.sync_generation);
  const sync_generation =
    Number.isFinite(genRaw) && genRaw > 0 ? Math.floor(genRaw) : undefined;
  return {
    company_name: name || DEFAULT_COMPANY_NAME,
    whatsapp: wa || null,
    phone_link: typeof s.phone_link === "string" ? s.phone_link.trim() : null,
    ...(sync_generation != null ? { sync_generation } : {}),
    ...savedTimes(s),
  };
}

export function normalizeDefaultSchedule(raw: unknown): DefaultSchedule {
  if (!raw || typeof raw !== "object") return {};
  const out: DefaultSchedule = {};
  for (const [propertyId, ids] of Object.entries(
    raw as Record<string, unknown>
  )) {
    if (!propertyId || !Array.isArray(ids)) continue;
    const employeeIds = ids
      .map((id) => String(id ?? "").trim())
      .filter(Boolean);
    // Keep empty arrays — "Save as default" may snapshot cleared places
    out[propertyId] = [...new Set(employeeIds)];
  }
  return out;
}

function normalizeCostItem(
  c: Partial<PropertyCostItem> & { label?: string }
): PropertyCostItem | null {
  const label = (c.label ?? "").trim();
  if (!label) return null;
  return {
    id: c.id || createId("c"),
    label,
    amount: Number(c.amount) || 0,
  };
}

export function normalizeOwner(o: Partial<Owner> & { name?: string }): Owner {
  const wa = (o.whatsapp ?? "").toString().trim();
  return {
    id: o.id ?? createId("o"),
    name: (o.name ?? "").trim(),
    whatsapp: wa || null,
    archived: !!o.archived || undefined,
    ...savedTimes(o),
  };
}

export function normalizeProperty(
  p: Partial<Property> & { id?: string; name?: string }
): Property {
  const hasSplit = p.single_beds !== undefined || p.double_beds !== undefined;
  const single = hasSplit ? Number(p.single_beds) || 0 : Number(p.beds) || 0;
  const double = hasSplit ? Number(p.double_beds) || 0 : 0;

  const singleSheet = Number(p.single_sheet_cost) || 0;
  const doubleSheet = Number(p.double_sheet_cost) || 0;
  const extraSheetFlat = Number(p.extra_sheet_cost) || 0;
  const pillow = Number(p.pillow_cost) || 0;
  const legacySheet = Number(p.bedsheet_cost) || 0;

  // Pillow covers per bed — default 1 per single, 2 per double
  const hasPillowCovers =
    p.pillow_covers_single !== undefined ||
    p.pillow_covers_double !== undefined;
  const pillowCoversSingle = hasPillowCovers
    ? Number(p.pillow_covers_single) || 0
    : 1;
  const pillowCoversDouble = hasPillowCovers
    ? Number(p.pillow_covers_double) || 0
    : 2;

  let extraCosts: PropertyCostItem[] = [];
  let other = 0;
  if (Array.isArray(p.extra_costs) && p.extra_costs.length > 0) {
    extraCosts = p.extra_costs
      .map(normalizeCostItem)
      .filter((c): c is PropertyCostItem => !!c);
    // Prefer the flat Extra cost field (UI) when present; else sum labeled items
    if (p.other_cost !== undefined || p.product_cost !== undefined) {
      other =
        p.other_cost !== undefined
          ? Number(p.other_cost) || 0
          : Number(p.product_cost) || 0;
    } else {
      other = extraCosts.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    }
  } else {
    other =
      p.product_cost !== undefined
        ? Number(p.product_cost) || 0
        : p.other_cost !== undefined
          ? Number(p.other_cost) || 0
          : 0;
    extraCosts = [];
  }

  const extraPillows = Number(p.extra_pillows) || 0;
  // pillow_cost applies only to extra pillows (not bed pillow covers)
  const unitLinen =
    single * singleSheet + double * doubleSheet + extraPillows * pillow;
  // Prefer unit rates only when any rate is set; otherwise keep legacy flat linen
  // (saved properties always have sheet fields as 0, which used to wipe legacy totals).
  const useUnitRates = singleSheet > 0 || doubleSheet > 0 || pillow > 0;
  const bedsheetTotal = useUnitRates ? unitLinen : legacySheet || unitLinen;

  return {
    id: p.id ?? createId("p"),
    owner: (p.owner ?? "").trim(),
    name: (p.name ?? "Unnamed").trim(),
    size: toPropertySize(p.size),
    single_beds: single,
    double_beds: double,
    beds: single + double,
    pillow_covers_single: pillowCoversSingle,
    pillow_covers_double: pillowCoversDouble,
    extra_pillows: extraPillows,
    owner_amount:
      p.owner_amount !== undefined
        ? Number(p.owner_amount) || 0
        : Number(p.amount) || 0,
    employee_pay_amount:
      p.employee_pay_amount !== undefined
        ? Number(p.employee_pay_amount) || 0
        : Number(p.amount) || 0,
    amount:
      p.owner_amount !== undefined
        ? Number(p.owner_amount) || 0
        : Number(p.amount) || 0,
    single_sheet_cost: singleSheet,
    double_sheet_cost: doubleSheet,
    extra_sheet_cost: extraSheetFlat,
    pillow_cost: pillow,
    extra_costs: extraCosts,
    other_cost: other,
    bedsheet_cost: bedsheetTotal,
    product_cost: other,
    archived: !!p.archived,
    ...savedTimes(p),
    ...externalFields(p),
  };
}

/**
 * The address and the Krossbooking link of a place. Only keys that have a value: an
 * `undefined` here would hide the other device's value in a merge.
 */
export function externalFields(
  p: Partial<Property>
): Pick<
  Property,
  | "external_source"
  | "external_key"
  | "external_account"
  | "external_hotel"
  | "external_room_id"
  | "external_synced_at"
  | "address"
  | "merged_into"
> {
  return {
    ...(p.external_source === "krossbooking" &&
      p.external_key && { external_source: p.external_source }),
    ...(p.external_key && { external_key: p.external_key }),
    ...(p.external_account && { external_account: p.external_account }),
    ...(p.external_hotel && { external_hotel: p.external_hotel }),
    ...(p.external_room_id && { external_room_id: p.external_room_id }),
    ...(p.external_synced_at && { external_synced_at: p.external_synced_at }),
    // Empty is a value too: the owner removed the address.
    ...(p.address !== undefined && { address: String(p.address).trim() }),
    ...(p.merged_into && { merged_into: p.merged_into }),
  };
}

/** Lower-case Gmail / Google address, or null when empty or not an email. */
export function normalizeEmail(
  value: string | null | undefined
): string | null {
  const email = (value ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export function normalizeEmployee(
  e: Partial<Employee> & { id?: string; name?: string }
): Employee {
  return {
    id: e.id ?? createId("e"),
    name: (e.name ?? "Unnamed").trim(),
    phone: e.phone ?? null,
    email: normalizeEmail(e.email),
    color_code: e.color_code || "#0d9488",
    archived: !!e.archived,
    ...savedTimes(e),
  };
}

export function normalizeJob(j: Partial<Job> & { id?: string }): Job {
  const id = j.id ?? createId("j");
  const assignments = (j.job_assignments ?? []).map((a) => ({
    id: a.id || createId("a"),
    job_id: id,
    employee_id: a.employee_id,
    employee_name: a.employee_name || a.employees?.name || "Cleaner",
  }));

  const status: Job["status"] =
    j.status === "completed" || j.status === "cancelled" ? j.status : "pending";

  return {
    id,
    property_id: j.property_id ?? "",
    date: j.date ?? "",
    status,
    linen_cost: Number(j.linen_cost) || 0,
    product_cost: Number(j.product_cost) || 0,
    charged_amount: Number(j.charged_amount) || 0,
    employee_pay_amount:
      j.employee_pay_amount !== undefined
        ? Number(j.employee_pay_amount) || 0
        : Number(j.charged_amount) || 0,
    place_name: j.place_name || j.properties?.name || "",
    owner_name: j.owner_name || j.properties?.owner || "",
    place_size: toPropertySize(j.place_size ?? j.properties?.size),
    single_beds: Number(j.single_beds) || 0,
    double_beds: Number(j.double_beds) || 0,
    pillow_covers_single:
      j.pillow_covers_single !== undefined
        ? Number(j.pillow_covers_single) || 0
        : Number(j.single_beds) || 0,
    pillow_covers_double:
      j.pillow_covers_double !== undefined
        ? Number(j.pillow_covers_double) || 0
        : (Number(j.double_beds) || 0) * 2,
    extra_pillows: Number(j.extra_pillows) || 0,
    extra_sheet_cost: Number(j.extra_sheet_cost) || 0,
    single_sheet_cost:
      j.single_sheet_cost !== undefined
        ? Number(j.single_sheet_cost) || 0
        : undefined,
    double_sheet_cost:
      j.double_sheet_cost !== undefined
        ? Number(j.double_sheet_cost) || 0
        : undefined,
    pillow_cost:
      j.pillow_cost !== undefined ? Number(j.pillow_cost) || 0 : undefined,
    notes: j.notes?.trim() ? j.notes.trim() : null,
    job_assignments: assignments,
    created_at: j.created_at,
    updated_at: j.updated_at || j.created_at,
    ...(j.details_at && { details_at: j.details_at }),
    ...(j.notes_at && { notes_at: j.notes_at }),
    ...(j.followed_at && { followed_at: j.followed_at }),
    hours_worked: j.hours_worked,
    ...(j.krossbooking && { krossbooking: j.krossbooking }),
  };
}

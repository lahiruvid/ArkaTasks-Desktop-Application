/**
 * Places and employees that were deleted permanently.
 *
 * Every device merges its data with the cloud, so a copy on a device that was offline would
 * bring them back. The database remembers their ids (`delete_permanently` in
 * supabase/schema.sql) and sends them along in `AppData.deleted`.
 */

import type { AppData, DeletedItems } from "@/types/database";

const idList = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? raw.filter((id): id is string => typeof id === "string" && id !== "")
    : [];

const union = (a: string[], b: string[]): string[] =>
  [...new Set([...a, ...b])].sort();

/** Undefined when nothing was ever deleted. */
export function mergeDeleted(
  a: unknown,
  b?: unknown
): DeletedItems | undefined {
  const [first, second] = [a, b].map(
    (raw) => (raw ?? {}) as Partial<Record<keyof DeletedItems, unknown>>
  );
  const places = union(idList(first.places), idList(second.places));
  const employees = union(idList(first.employees), idList(second.employees));
  return places.length + employees.length > 0
    ? { places, employees }
    : undefined;
}

/** The data without everything that `deleted` names. Jobs always stay. */
export function withoutDeleted<
  T extends Pick<AppData, "properties" | "employees" | "default_schedule">,
>(data: T, deleted: DeletedItems | undefined): T {
  if (!deleted) return data;
  const places = new Set(deleted.places);
  const employees = new Set(deleted.employees);
  return {
    ...data,
    properties: data.properties.filter((p) => !places.has(p.id)),
    employees: data.employees.filter((e) => !employees.has(e.id)),
    default_schedule: Object.fromEntries(
      Object.entries(data.default_schedule ?? {}).filter(
        ([placeId]) => !places.has(placeId)
      )
    ),
  };
}

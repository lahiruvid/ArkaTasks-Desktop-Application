/** The owner's own order of the places in the Schedule, one for each of its two sections. */

import type { PlaceOrder, ScheduleOrder } from "@/types/database";

export type ScheduleSection = keyof ScheduleOrder;

const SECTIONS: ScheduleSection[] = ["krossbooking", "own"];

const readOrder = (raw: unknown): PlaceOrder | undefined => {
  const { ids, updated_at } = (raw ?? {}) as Partial<PlaceOrder>;
  return Array.isArray(ids) && typeof updated_at === "string"
    ? {
        ids: [...new Set(ids.filter((id) => typeof id === "string"))],
        updated_at,
      }
    : undefined;
};

/** The newest order of each section. Undefined when the owner never moved a row. */
export function mergeScheduleOrder(
  a: unknown,
  b?: unknown
): ScheduleOrder | undefined {
  const [first, second] = [a, b].map(
    (raw) => (raw ?? {}) as Partial<Record<ScheduleSection, unknown>>
  );
  const merged: ScheduleOrder = {};
  for (const section of SECTIONS) {
    const orders = [readOrder(first[section]), readOrder(second[section])]
      .filter((order) => order !== undefined)
      .sort((x, y) => y.updated_at.localeCompare(x.updated_at));
    if (orders[0]) merged[section] = orders[0];
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

type Sortable = { id: string; name: string; created_at?: string };

/** The owner's order. A place that is not in it yet comes last, the newest at the bottom. */
export function sortByOrder<T extends Sortable>(
  places: T[],
  ids: readonly string[]
): T[] {
  const position = new Map(ids.map((id, index) => [id, index]));
  const of = (place: T) => position.get(place.id) ?? ids.length;
  return [...places].sort(
    (a, b) =>
      of(a) - of(b) ||
      (a.created_at ?? "").localeCompare(b.created_at ?? "") ||
      a.name.localeCompare(b.name)
  );
}

/** Takes the place at `from` out of the list and puts it in at `to`. */
export function moveItem<T>(
  items: readonly T[],
  from: number,
  to: number
): T[] {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/**
 * The whole saved order after the owner arranged the rows of one day. A place that is not on
 * this day keeps its spot.
 */
export function withArranged(
  ids: readonly string[],
  arranged: readonly string[]
): string[] {
  const onScreen = new Set(arranged);
  const known = new Set(ids);
  const next = arranged[Symbol.iterator]();
  const all = [...ids, ...arranged.filter((id) => !known.has(id))];
  return all.map((id) => (onScreen.has(id) ? (next.next().value ?? id) : id));
}

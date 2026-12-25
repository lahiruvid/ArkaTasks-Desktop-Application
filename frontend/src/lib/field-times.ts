/**
 * When each field of a record was last changed by hand.
 *
 * Two computers can change the same record before they see each other's change: the price here,
 * the beds there. Every field has its own time, so both changes stay, and the newest value of a
 * field wins on every computer. A computer that only shows an old value never brings it back.
 */

/** ISO times by field name. `base` is for all fields that are not named. */
export type FieldTimes = Record<string, string>;

type Fields = Record<string, unknown>;

/** A record that says when it was changed. */
export type Timed = {
  created_at?: string;
  updated_at?: string;
  /** Missing: nobody changed it since version 1.0.7. Then `updated_at` is for all fields. */
  field_times?: FieldTimes;
};

const BASE = "base";
/** They say something about the record. The owner never changes them himself. */
const NOT_FIELDS = new Set(["id", "created_at", "updated_at", "field_times"]);

const toMs = (time: string | undefined): number => {
  const ms = Date.parse(time ?? "");
  return Number.isNaN(ms) ? 0 : ms;
};

/** Below 0: `a` is older. */
export const compareTimes = (
  a: string | undefined,
  b: string | undefined
): number => toMs(a) - toMs(b);

export const newest = (a: string, b: string): string =>
  compareTimes(a, b) >= 0 ? a : b;

const fieldsOf = (...records: Fields[]): string[] =>
  [...new Set(records.flatMap(Object.keys))].filter(
    (field) => !NOT_FIELDS.has(field)
  );

/** The names of the fields that are not the same. */
export function changedFields(before: object, after: object): string[] {
  const [a, b] = [before as Fields, after as Fields];
  return fieldsOf(a, b).filter(
    (field) => JSON.stringify(a[field]) !== JSON.stringify(b[field])
  );
}

/** Only what is different in `after`. A form must not save what it only shows. */
export function changesOf<T extends object>(before: T, after: T): Partial<T> {
  const changed = new Set(changedFields(before, after));
  return Object.fromEntries(
    Object.entries(after).filter(([field]) => changed.has(field))
  ) as Partial<T>;
}

/** The times of saved data, in one order, so that the same times always look the same. */
export function readFieldTimes(raw: unknown): FieldTimes | undefined {
  const times = Object.entries((raw ?? {}) as Fields)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return times.length > 0 ? Object.fromEntries(times) : undefined;
}

/** Empty: nobody knows when, so every known time is newer. */
const baseOf = ({ field_times, updated_at, created_at }: Timed): string =>
  field_times ? (field_times[BASE] ?? "") : (updated_at ?? created_at ?? "");

/** `times` with `now` for every field that is different in `after`. */
export function timesAfter(
  before: object,
  after: object,
  times: FieldTimes | undefined,
  now: string
): FieldTimes | undefined {
  const changed = changedFields(before, after).map((field) => [field, now]);
  return changed.length > 0
    ? readFieldTimes({ ...times, ...Object.fromEntries(changed) })
    : times;
}

/** `after` with the time of this change. The same record when nothing is different. */
export function edited<T extends Timed>(before: T, after: T): T {
  if (changedFields(before, after).length === 0) return before;
  const now = new Date().toISOString();
  const base = baseOf(before);
  const times = { ...(base && { [BASE]: base }), ...before.field_times };
  return {
    ...after,
    updated_at: now,
    field_times: timesAfter(before, after, times, now),
  };
}

/** When this field was changed last. Empty: nobody knows. */
export const timeOf = (record: Timed, field: string): string =>
  record.field_times?.[field] ?? baseOf(record);

/** The record in which this field was changed last. Null: at the same time in both. */
export function newerIn<T extends Timed>(field: string, a: T, b: T): T | null {
  const difference = compareTimes(timeOf(a, field), timeOf(b, field));
  return difference === 0 ? null : difference > 0 ? a : b;
}

type Dated = { fields: Fields; times: FieldTimes };

/**
 * Each field from the side that changed it last. On a tie, and without any times, `first`
 * decides. A field that is only missing, and that nobody took away, comes from the other side:
 * an older version does not know it.
 */
export function mergeFields(first: Dated, second: Dated): Dated {
  const base = newest(first.times[BASE] ?? "", second.times[BASE] ?? "");
  const fields: Fields = {};
  const times: FieldTimes = {};
  for (const field of fieldsOf(first.fields, second.fields)) {
    const [a, b] = [first, second].map(
      ({ times: all }) => all[field] ?? all[BASE] ?? ""
    );
    const [winner, other] =
      compareTimes(a, b) < 0 ? [second, first] : [first, second];
    const value = winner.fields[field];
    const isTakenAway = winner.times[field] !== undefined;
    fields[field] =
      value === undefined && !isTakenAway ? other.fields[field] : value;
    const time = newest(a, b);
    if (compareTimes(time, base) > 0) times[field] = time;
  }
  return { fields, times: { ...times, ...(base && { [BASE]: base }) } };
}

/** Both versions of one record as one, with the newest value of every field. */
export function mergeRecords<T extends Timed>(first: T, second: T): T {
  const dated = (record: T): Dated => ({
    fields: record as Fields,
    times: { ...record.field_times, [BASE]: baseOf(record) },
  });
  const { fields, times } = mergeFields(dated(first), dated(second));
  const updated_at = newest(first.updated_at ?? "", second.updated_at ?? "");
  // The base alone says no more than `updated_at`.
  const hasOwnTimes = Object.keys(times).some((field) => field !== BASE);
  return {
    ...second,
    ...first,
    ...fields,
    created_at: first.created_at ?? second.created_at,
    updated_at: updated_at || undefined,
    field_times: hasOwnTimes ? readFieldTimes(times) : undefined,
  };
}

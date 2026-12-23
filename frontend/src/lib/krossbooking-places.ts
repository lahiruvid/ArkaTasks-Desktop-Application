/**
 * Puts Krossbooking's cleaning list into the owner's own places and jobs.
 *
 * From Krossbooking: the name and address of a place, and the check-in details of a day.
 * From the owner, never changed here: beds, prices, owner, "archived", cleaners, ticks and
 * notes. A place that is not in a list is left alone.
 */

import type { CleaningList, CleaningRow } from "@/lib/desktop";
import {
  ADDED_BY_SYNC,
  addProperty,
  getAllProperties,
  normalizeProperty,
  saveKrossbookingJobs,
  updateProperty,
  type KrossbookingJob,
} from "@/lib/store";
import type { KrossbookingDetails, Property } from "@/types/database";

export type AppliedList = {
  /** Different places in the list. */
  places: number;
  newPlaces: number;
  /** Places with a new name or address. */
  changedPlaces: number;
  newJobs: number;
  changedJobs: number;
};

/** Same key, same id, on every device: two devices never make two copies. */
export function placeIdFor(sourceKey: string): string {
  // cyrb53: a small, stable 53-bit hash. Not for security.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < sourceKey.length; i++) {
    const ch = sourceKey.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `kb_${hash.toString(36).padStart(11, "0")}`;
}

export const isKrossbookingPlace = (
  place: Pick<Property, "external_source">
): boolean => place.external_source === "krossbooking";

/** "Check-in 17:00 · 5 guests" */
export function checkInText(details: KrossbookingDetails): string {
  const { check_in_time, guests } = details;
  return [
    check_in_time ? `Check-in ${check_in_time}` : "Check-in, no time",
    guests === null ? "" : `${guests} ${guests === 1 ? "guest" : "guests"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What else the list says: check-out, beds and note. Empty when there is nothing. */
export function otherDetailsText(details: KrossbookingDetails): string {
  return [
    details.check_out && `Check-out ${details.check_out}`,
    details.beds_type && `Beds: ${details.beds_type}`,
    details.notes,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Finds the place of a row, or adds it, and takes over a new name or address. */
function savePlace(
  row: CleaningRow,
  sourceKey: string,
  result: AppliedList
): Property {
  const id = placeIdFor(sourceKey);
  const now = new Date().toISOString();
  const link = {
    external_source: "krossbooking" as const,
    external_key: sourceKey,
    external_synced_at: now,
  };
  const places = getAllProperties();
  // By id as well: an old version of the app on another device can drop the link.
  const place =
    places.find((p) => p.external_key === sourceKey) ??
    places.find((p) => p.id === id);

  if (!place) {
    const added = normalizeProperty({
      id,
      name: row.name,
      address: row.address,
      created_at: now,
      updated_at: ADDED_BY_SYNC,
      ...link,
    });
    addProperty(added);
    result.newPlaces += 1;
    return added;
  }

  const address = row.address || place.address;
  if (
    place.name === row.name &&
    place.address === address &&
    place.external_key === sourceKey
  )
    return place;
  const changed = { ...place, name: row.name, address, ...link };
  updateProperty(place.id, changed);
  result.changedPlaces += 1;
  return changed;
}

/** Applies a list to this device's data. The same list again changes nothing. */
export function applyCleaningList(list: CleaningList): AppliedList {
  const result: AppliedList = {
    places: 0,
    newPlaces: 0,
    changedPlaces: 0,
    newJobs: 0,
    changedJobs: 0,
  };
  // Today's and tomorrow's list can hold the same room. The later row counts.
  const rowById = new Map(list.rows.map((row) => [row.id, row]));
  const placeById = new Map(
    [...rowById].map(([id, row]) => [
      id,
      savePlace(row, `kb:${list.hotel_id}:${id}`, result),
    ])
  );
  const jobs = new Map<string, KrossbookingJob>();
  for (const row of list.rows) {
    const property = placeById.get(row.id);
    if (!property || property.archived || !row.check_in) continue;
    jobs.set(`${row.id}|${row.check_in.date}`, {
      property,
      date: row.check_in.date,
      details: {
        check_in_time: row.check_in.time,
        check_out: row.check_out,
        guests: row.guests,
        beds_type: row.beds_type,
        notes: row.notes,
      },
    });
  }
  const saved = saveKrossbookingJobs([...jobs.values()]);
  return {
    ...result,
    places: rowById.size,
    newJobs: saved.added,
    changedJobs: saved.changed,
  };
}

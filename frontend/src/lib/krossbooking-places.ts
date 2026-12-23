/**
 * Puts Krossbooking's cleaning lists into the owner's own places and jobs.
 *
 * A place is the same when its room and address are the same. The list's own ID is no help:
 * it belongs to a row, and the same place gets another one every day.
 *
 * From the owner, never changed here: name, address, beds, prices, owner, "archived",
 * cleaners, ticks and notes. A place that is not in a list is left alone.
 */

import {
  FIRST_ACCOUNT,
  type CleaningList,
  type CleaningRow,
} from "@/lib/desktop";
import { cleaningDay } from "@/lib/cleaning-day";
import { bestPlace, placeKey } from "@/lib/duplicate-places";
import { isKrossbookingPlace } from "@/lib/job-day";
import {
  ADDED_BY_SYNC,
  saveListedJobs,
  type ListedJob,
  type SavedJobs,
} from "@/lib/krossbooking-jobs";
import {
  addProperty,
  getAllProperties,
  normalizeProperty,
  readStoreSnapshot,
  updateProperty,
} from "@/lib/store";
import type { Property } from "@/types/database";

export type AppliedLists = SavedJobs & {
  /** Different places in the lists. */
  places: number;
  newPlaces: number;
  /** Jobs in the list of each day, by yyyy-MM-dd. */
  jobs: Record<string, number>;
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

/**
 * The id for a new place with this key. The ids of permanently deleted places are never used
 * again, so a place that Krossbooking lists again later starts as a new one.
 */
function freePlaceId(key: string, isTaken: (id: string) => boolean): string {
  const base = placeIdFor(key);
  let id = base;
  for (let n = 2; isTaken(id); n++) id = `${base}_${n}`;
  return id;
}

const isDeleted = (id: string) =>
  !!readStoreSnapshot().deleted?.places.includes(id);

/** The place of a row, or undefined when it is a new one. */
function findPlace(row: CleaningRow, key: string): Property | undefined {
  const data = readStoreSnapshot();
  const places = getAllProperties().filter((p) => !p.merged_into);
  const same = places.filter(
    (p) => p.external_key === key || placeKey(p.name, p.address) === key
  );
  if (same.length > 0) return bestPlace(same, data);
  if (!row.address) {
    const roomOf = (p: Property) => placeKey(p.name, "");
    const sameRoom = places.filter(
      (p) => isKrossbookingPlace(p) && roomOf(p) === placeKey(row.name, "")
    );
    if (sameRoom.length === 1) return sameRoom[0];
  }
  // By id as well: an old version of the app on another device can drop the link.
  const id = freePlaceId(key, isDeleted);
  const byId = getAllProperties().find((p) => p.id === id);
  return byId?.merged_into
    ? places.find((p) => p.id === byId.merged_into)
    : byId;
}

/** Finds the place of a row, or adds it. */
function savePlace(
  row: CleaningRow,
  accountId: string
): { place: Property; isNew: boolean } {
  const key = placeKey(row.name, row.address);
  const now = new Date().toISOString();
  const place = findPlace(row, key);
  if (!place) {
    const added = normalizeProperty({
      id: freePlaceId(
        key,
        (id) => isDeleted(id) || getAllProperties().some((p) => p.id === id)
      ),
      name: row.name,
      address: row.address,
      external_source: "krossbooking",
      external_key: key,
      external_account: accountId,
      external_synced_at: now,
      created_at: now,
      updated_at: ADDED_BY_SYNC,
    });
    addProperty(added);
    return { place: added, isNew: true };
  }
  // A place the owner added by hand keeps being his: only the link is new.
  const hasNewKey = !!place.external_key?.includes("|") || !row.address;
  if (hasNewKey && place.external_account) return { place, isNew: false };
  const linked: Property = {
    ...place,
    address: place.address || row.address,
    external_key: hasNewKey ? (place.external_key ?? key) : key,
    external_account: place.external_account ?? accountId,
    external_synced_at: now,
  };
  updateProperty(place.id, linked);
  return { place: linked, isNew: false };
}

/** The rows of all days, one entry for each place and next check-in. */
function toListedJobs(
  lists: CleaningList[],
  placeOf: (row: CleaningRow) => Property
): ListedJob[] {
  const items = new Map<string, ListedJob>();
  for (const { day, rows } of lists) {
    for (const row of rows) {
      const place = placeOf(row);
      if (place.archived) continue;
      const checkInDate = row.check_in?.date ?? null;
      const key = `${place.id}|${checkInDate}`;
      const days = items.get(key)?.days ?? [];
      items.set(key, {
        place,
        checkInDate,
        days: days.includes(day) ? days : [...days, day],
        beds: row.beds,
        rowId: row.id,
        details: {
          check_in_time: row.check_in?.time ?? null,
          check_out: row.check_out,
          guests: row.guests,
          beds_type: row.beds_type,
          notes: row.notes,
        },
      });
    }
  }
  return [...items.values()];
}

/** Applies the lists of one account. The same lists again change nothing. */
export function applyCleaningLists(
  accountId: string,
  lists: CleaningList[]
): AppliedLists {
  const placeByKey = new Map<string, Property>();
  let newPlaces = 0;
  const placeOf = (row: CleaningRow): Property => {
    const key = placeKey(row.name, row.address);
    const known = placeByKey.get(key);
    if (known) return known;
    const { place, isNew } = savePlace(row, accountId);
    if (isNew) newPlaces += 1;
    placeByKey.set(key, place);
    return place;
  };
  const items = toListedJobs(lists, placeOf);
  const today = cleaningDay();
  // A list with rows that could not be read does not say what is missing.
  const comingDays = lists
    .filter(({ day, skipped }) => day > today && skipped === 0)
    .map(({ day }) => day);
  const saved = saveListedJobs(items, accountId, comingDays);
  const places = new Set([...placeByKey.values()].map((p) => p.id)).size;
  const jobs = Object.fromEntries(
    lists.map(({ day }) => [
      day,
      items.filter((item) => item.days.includes(day)).length,
    ])
  );
  return { ...saved, places, newPlaces, jobs };
}

/**
 * The owner removed an account. Its places stay, and from now on they are ordinary places
 * that he plans himself: no list tells any more on which days they need cleaning.
 */
export function keepPlacesOfRemovedAccount(accountId: string) {
  for (const place of getAllProperties()) {
    // Version 1.0.1 had only the first account and did not save it on the place.
    const account = place.external_account ?? FIRST_ACCOUNT;
    if (!isKrossbookingPlace(place) || account !== accountId) continue;
    updateProperty(place.id, { ...place, external_source: undefined });
  }
}

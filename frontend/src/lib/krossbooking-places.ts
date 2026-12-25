/**
 * Puts Krossbooking's cleaning lists into the owner's own places and jobs.
 *
 * `krossbooking-rooms.ts` finds the place of a room, by hotel and room number. A place that
 * has no number yet gets it here. The list's own ID is no help: it belongs to a row, and the
 * same place gets another one every day.
 *
 * From the owner, never changed here: name, address, beds, prices, owner, "archived",
 * cleaners, ticks and notes. A place that is not in a list is left alone.
 */

import type { CleaningList, CleaningRow } from "@/lib/desktop";
import { cleaningDay } from "@/lib/cleaning-day";
import type { CleanTaps } from "@/lib/day-progress";
import { placeKey } from "@/lib/duplicate-places";
import { isKrossbookingPlace } from "@/lib/job-day";
import { accountOf, type ListSource } from "@/lib/krossbooking-hotels";
import {
  ADDED_BY_SYNC,
  saveListedJobs,
  type ListedJob,
  type SavedJobs,
} from "@/lib/krossbooking-jobs";
import {
  addHotel,
  findPlace,
  freePlaceId,
  giveLabelBack,
  isDeleted,
  isOfOtherHotel,
  roomKey,
} from "@/lib/krossbooking-rooms";
import { normalizeProperty } from "@/lib/records";
import {
  addProperty,
  getAllProperties,
  readStoreSnapshot,
  saveAppData,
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

/** Finds the place of a row, or adds it. */
function savePlace(
  row: CleaningRow,
  source: ListSource
): { place: Property; isNew: boolean } {
  const { accountId, hotelId } = source;
  const key = placeKey(row.name, row.address);
  const now = new Date().toISOString();
  const place = findPlace(row, source);
  if (!place) {
    const added = normalizeProperty({
      id: freePlaceId(
        roomKey(hotelId, row.room_id),
        (id) => isDeleted(id) || getAllProperties().some((p) => p.id === id)
      ),
      name: row.name,
      address: row.address,
      external_source: "krossbooking",
      external_key: key,
      external_account: accountId,
      external_hotel: hotelId,
      external_room_id: row.room_id,
      external_synced_at: now,
      created_at: now,
      updated_at: ADDED_BY_SYNC,
    });
    addProperty(added);
    return { place: added, isNew: true };
  }
  // A place the owner added by hand keeps being his: only the link is new. A key that ends
  // here has no address yet. It comes with the first list that has it.
  const hasNewKey =
    !row.address ||
    (!!place.external_key?.includes("|") && !place.external_key.endsWith("|"));
  // Another hotel has another number for the same place. The first hotel keeps it.
  const isOther = isOfOtherHotel(place, row, source);
  const isLinked =
    isOther ||
    (place.external_hotel === hotelId &&
      place.external_room_id === row.room_id);
  if (hasNewKey && place.external_account && isLinked)
    return { place, isNew: false };
  const linked: Property = {
    ...place,
    address: place.address || row.address,
    external_key: hasNewKey ? (place.external_key ?? key) : key,
    external_account: place.external_account ?? accountId,
    ...(!isOther && {
      external_hotel: hotelId,
      external_room_id: row.room_id,
    }),
    external_synced_at: now,
  };
  updateProperty(place.id, linked);
  return { place: linked, isNew: false };
}

/** Saves what the owner calls a hotel, for all his devices. */
export function nameHotel(hotelId: string, name: string) {
  const hotels = readStoreSnapshot().krossbooking_hotels;
  if (hotels?.[hotelId]?.name === name) return;
  const updated_at = new Date().toISOString();
  saveAppData({
    krossbooking_hotels: { ...hotels, [hotelId]: { name, updated_at } },
  });
}

/** The rows of all days, one entry for each place and day. */
function toListedJobs(
  lists: CleaningList[],
  placeOf: (row: CleaningRow) => Property
): ListedJob[] {
  const items = new Map<string, ListedJob>();
  for (const { day, rows } of lists) {
    for (const row of rows) {
      const place = placeOf(row);
      const key = `${place.id}|${day}`;
      if (place.archived || items.has(key)) continue;
      items.set(key, {
        place,
        day,
        beds: row.beds,
        rowId: row.id,
        isListed: row.is_listed,
        details: {
          check_in_date: row.check_in?.date ?? null,
          check_in_time: row.check_in?.time ?? null,
          next_unknown: !row.next_known || undefined,
          check_out: row.check_out,
          guests: row.guests,
          beds_type: row.beds_type,
          notes: row.notes,
          guests_leaving: row.guests_leaving,
          same_day: row.same_day,
        },
      });
    }
  }
  return [...items.values()];
}

/**
 * Applies the lists of one account. The same lists again change nothing. `taps`: the places
 * that are cleaned already. Null: not known now.
 */
export function applyCleaningLists(
  source: ListSource,
  lists: CleaningList[],
  taps: CleanTaps | null
): AppliedLists {
  addHotel(source);
  // Another computer can call the same hotel something else. The first name stays.
  if (!readStoreSnapshot().krossbooking_hotels?.[source.hotelId])
    nameHotel(source.hotelId, source.name);
  const placeByRoom = new Map<string, Property>();
  let newPlaces = 0;
  const placeOf = (row: CleaningRow): Property => {
    const known = placeByRoom.get(row.room_id);
    if (known) return known;
    const { place, isNew } = savePlace(row, source);
    if (isNew) newPlaces += 1;
    placeByRoom.set(row.room_id, place);
    return place;
  };
  const items = toListedJobs(lists, placeOf);
  const today = cleaningDay();
  const days = lists.map(({ day }) => day).filter((day) => day >= today);
  const saved = saveListedJobs(items, source, days, taps);
  giveLabelBack(source);
  const places = new Set([...placeByRoom.values()].map((p) => p.id)).size;
  const jobs = Object.fromEntries(
    lists.map(({ day }) => [
      day,
      items.filter((item) => item.day === day).length,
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
    if (!isKrossbookingPlace(place) || accountOf(place) !== accountId) continue;
    updateProperty(place.id, { ...place, external_source: undefined });
  }
}

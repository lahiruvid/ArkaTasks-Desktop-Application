/**
 * Finds the owner's place for a room of Krossbooking.
 *
 * It is the same room when hotel and room number are the same. Everything else here is for a
 * place that has no number yet, or that an older version saved without its hotel.
 */

import { FIRST_ACCOUNT, type CleaningRow } from "@/lib/desktop";
import { bestPlace, placeKey } from "@/lib/duplicate-places";
import { isKrossbookingPlace } from "@/lib/job-day";
import { accountOf, type ListSource } from "@/lib/krossbooking-hotels";
import {
  getAllProperties,
  readStoreSnapshot,
  saveAppData,
  updateProperty,
} from "@/lib/store";
import type { Property } from "@/types/database";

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

/** What the id of a new place is made from. */
export const roomKey = (hotelId: string, roomId: string): string =>
  `kb:${hotelId}#${roomId}`;

/**
 * The id for a new place with this key. The ids of permanently deleted places are never used
 * again, so a place that Krossbooking lists again later starts as a new one.
 */
export function freePlaceId(
  key: string,
  isTaken: (id: string) => boolean
): string {
  const base = placeIdFor(key);
  let id = base;
  for (let n = 2; isTaken(id); n++) id = `${base}_${n}`;
  return id;
}

export const isDeleted = (id: string): boolean =>
  !!readStoreSnapshot().deleted?.places.includes(id);

/** Name and address in a key of `placeKey`. Version 1.0.1 had other keys, without "|". */
function partsOf(key: string | undefined) {
  const [, name, address] = /^kb:(.*)\|(.*)$/.exec(key ?? "") ?? [];
  return name === undefined ? null : { name, address };
}

/** The addresses are the same or, when one of them is not known, the names. */
function looksLike(place: Property, row: CleaningRow): boolean {
  const room = partsOf(placeKey(row.name, row.address));
  const known = [place.external_key, placeKey(place.name, place.address)];
  return known.map(partsOf).some((parts) => {
    if (!parts || !room) return false;
    return parts.address && room.address
      ? parts.address === room.address
      : parts.name === room.name;
  });
}

/**
 * Same hotel and same room number. An older version saved only the account. The first account
 * has the same id on every computer, so its places must also look like the room.
 */
function isRoomOf(
  place: Property,
  row: CleaningRow,
  source: ListSource
): boolean {
  if (place.external_room_id !== row.room_id) return false;
  if (place.external_hotel) return place.external_hotel === source.hotelId;
  return accountOf(place) === source.accountId && looksLike(place, row);
}

/** The place belongs to another hotel, which keeps it. */
export function isOfOtherHotel(
  place: Property,
  row: CleaningRow,
  { accountId, hotelId }: ListSource
): boolean {
  if (place.external_hotel) return place.external_hotel !== hotelId;
  const isOtherAccount =
    !!place.external_account && place.external_account !== accountId;
  // The same place with the same number: another computer listed the same hotel.
  return isOtherAccount && place.external_room_id !== row.room_id;
}

/**
 * Until version 1.0.5 a place only knew the account that listed it. No other computer knows
 * this account, so this one adds the hotel. Not to the places of the first account:
 * `isRoomOf` looks closer at those.
 */
export function addHotel({ accountId, hotelId }: ListSource) {
  const isMine = (p: Property) =>
    accountId !== FIRST_ACCOUNT &&
    !p.external_hotel &&
    p.external_account === accountId;
  const { properties } = readStoreSnapshot();
  if (!properties.some(isMine)) return;
  // Not updated_at: that would let this device undo an edit made on another one.
  saveAppData({
    properties: properties.map((p) =>
      isMine(p) ? { ...p, external_hotel: hotelId } : p
    ),
  });
}

/**
 * Until version 1.0.5 a merge took the label "Krossbooking" away when the owner had added the
 * kept place by hand. The copy still has it.
 */
export function giveLabelBack({ hotelId }: ListSource) {
  const { properties } = readStoreSnapshot();
  const keptIds = new Set(
    properties.filter(isKrossbookingPlace).map((copy) => copy.merged_into)
  );
  for (const place of properties)
    if (
      place.external_hotel === hotelId &&
      keptIds.has(place.id) &&
      !isKrossbookingPlace(place)
    )
      updateProperty(place.id, { ...place, external_source: "krossbooking" });
}

/** A copy that the owner merged stands for the place he kept. */
function keptPlace(
  place: Property | undefined,
  byId: ReadonlyMap<string, Property>
): Property | undefined {
  const seen = new Set<Property>();
  let kept = place;
  while (kept?.merged_into && !seen.has(kept)) {
    seen.add(kept);
    kept = byId.get(kept.merged_into);
  }
  return kept?.merged_into ? undefined : kept;
}

/**
 * Without an address the name must be enough. It is not for a place of another hotel or with
 * another number: that is another room.
 */
function canBeMeant(
  place: Property,
  row: CleaningRow,
  { accountId, hotelId }: ListSource
): boolean {
  if (row.address || !isKrossbookingPlace(place)) return true;
  if (place.external_room_id) return false;
  return place.external_hotel
    ? place.external_hotel === hotelId
    : accountOf(place) === accountId;
}

/** The place of a row, or undefined when it is a new one. */
export function findPlace(
  row: CleaningRow,
  source: ListSource
): Property | undefined {
  const data = readStoreSnapshot();
  const all = getAllProperties();
  const byId = new Map(all.map((p) => [p.id, p]));
  const sameNumber = all
    .filter((p) => isRoomOf(p, row, source))
    .flatMap((p) => keptPlace(p, byId) ?? []);
  if (sameNumber.length > 0) return bestPlace(sameNumber, data);

  const key = placeKey(row.name, row.address);
  const places = all.filter((p) => !p.merged_into);
  if (row.address) {
    const same = places.filter(
      (p) => p.external_key === key || placeKey(p.name, p.address) === key
    );
    if (same.length > 0) return bestPlace(same, data);
  } else {
    const sameName = places.filter(
      (p) => canBeMeant(p, row, source) && placeKey(p.name, "") === key
    );
    if (sameName.length === 1) return sameName[0];
  }
  // By id as well: an old version of the app on another device can drop the link.
  return [roomKey(source.hotelId, row.room_id), key]
    .map((idKey) => keptPlace(byId.get(freePlaceId(idKey, isDeleted)), byId))
    .find((place) => place && canBeMeant(place, row, source));
}

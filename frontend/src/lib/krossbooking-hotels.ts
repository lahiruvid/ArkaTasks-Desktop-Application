/**
 * The hotels in Krossbooking. A hotel ID is the first part of the address, for example
 * https://demo-hotel.krossbooking.com, so it is the same on every computer. The id of an
 * account is not: each computer makes its own one for the same hotel.
 */

import { FIRST_ACCOUNT, type KrossbookingAccount } from "@/lib/desktop";
import type {
  Job,
  KrossbookingHotel,
  KrossbookingHotels,
  Property,
} from "@/types/database";

/** Version 1.0.1 had only the first account and did not save it on the place. */
export const accountOf = (place: Property): string =>
  place.external_account ?? FIRST_ACCOUNT;

/** Where a cleaning list comes from. */
export type ListSource = {
  accountId: string;
  hotelId: string;
  /** What the owner calls this account on this computer */
  name: string;
  /** False: another login on this computer opens the same hotel, maybe with other rooms. */
  isWholeHotel: boolean;
};

export function sourceOf(
  accounts: readonly KrossbookingAccount[],
  accountId: string
): ListSource {
  const account = accounts.find((a) => a.id === accountId);
  if (!account)
    throw new Error("This Krossbooking account does not exist any more.");
  const { hotel_id: hotelId, name } = account;
  const isWholeHotel =
    accounts.filter((a) => a.hotel_id === hotelId).length === 1;
  return { accountId, hotelId, name, isWholeHotel };
}

function readHotels(raw: unknown): [string, KrossbookingHotel][] {
  const entries = Object.entries(
    (raw ?? {}) as Record<string, Partial<KrossbookingHotel> | null>
  );
  return entries.flatMap(([hotelId, hotel]) => {
    const { name, updated_at } = hotel ?? {};
    return typeof name === "string" && name && typeof updated_at === "string"
      ? [[hotelId, { name, updated_at }]]
      : [];
  });
}

/** The newest name of each hotel. Undefined when no hotel has one. */
export function mergeHotels(
  a: unknown,
  b?: unknown
): KrossbookingHotels | undefined {
  const merged = new Map<string, KrossbookingHotel>();
  for (const [hotelId, hotel] of [...readHotels(a), ...readHotels(b)]) {
    const known = merged.get(hotelId);
    if (!known || known.updated_at < hotel.updated_at)
      merged.set(hotelId, hotel);
  }
  return merged.size > 0 ? Object.fromEntries(merged) : undefined;
}

export type HotelBook = {
  /** The hotel of a place on a day. Undefined: only another computer can know it. */
  hotelOf: (place: Property, job: Job | undefined) => string | undefined;
  nameOf: (hotelId: string) => string;
};

/**
 * Tells which hotel a cleaning belongs to, and what the owner calls that hotel. The accounts
 * of this computer help with what an older version saved without the hotel.
 */
export function hotelBook(
  names: KrossbookingHotels = {},
  accounts: readonly KrossbookingAccount[] = []
): HotelBook {
  return {
    hotelOf: (place, job) => {
      const details = job?.krossbooking;
      const accountId = details?.account_id ?? accountOf(place);
      return (
        details?.hotel_id ??
        place.external_hotel ??
        accounts.find((a) => a.id === accountId)?.hotel_id
      );
    },
    nameOf: (hotelId) =>
      names[hotelId]?.name ??
      accounts.find((a) => a.hotel_id === hotelId)?.name ??
      hotelId,
  };
}

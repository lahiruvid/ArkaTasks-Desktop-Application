/** The list on the Properties screen: hotel by hotel, then the owner's own places. */

import { isKrossbookingPlace } from "@/lib/job-day";
import { placesByHotel, type HotelBook } from "@/lib/krossbooking-hotels";
import type { Property } from "@/types/database";

/** The owner's own place counts too, as soon as Krossbooking has it in one of the hotels. */
const isInHotel = (place: Property): boolean =>
  isKrossbookingPlace(place) || !!place.external_hotel;

export const hasNoBeds = (place: Property): boolean =>
  !place.single_beds && !place.double_beds;

export const PLACE_FILTERS = {
  all: { label: "All", test: () => true },
  krossbooking: { label: "Krossbooking", test: isInHotel },
  beds: { label: "Beds not set", test: hasNoBeds },
} satisfies Record<string, { label: string; test: (p: Property) => boolean }>;

export type PlaceFilter = keyof typeof PLACE_FILTERS;

/** Finds a part of the name, the owner or the address. */
export function findPlaces(
  places: readonly Property[],
  filter: PlaceFilter,
  text: string
): Property[] {
  const words = text.trim().toLowerCase();
  return places
    .filter(PLACE_FILTERS[filter].test)
    .filter(({ name, owner, address }) =>
      [name, owner, address].some((t) => t?.toLowerCase().includes(words))
    );
}

export type PlaceGroup = {
  key: string;
  title: string;
  /** Empty: the title already says it, or these are the owner's own places */
  hotelId: string;
  isHotel: boolean;
  places: Property[];
  withoutBeds: number;
};

/** Only groups with places. */
export function placeGroups(
  places: readonly Property[],
  hotels: HotelBook
): PlaceGroup[] {
  const own = places.filter((p) => !isInHotel(p));
  return [
    ...placesByHotel(places.filter(isInHotel), hotels).map((hotel) => ({
      key: `hotel:${hotel.key}`,
      title: hotel.name,
      hotelId: hotel.hotelId,
      isHotel: true,
      places: hotel.places,
    })),
    {
      key: "own",
      title: "Added by you",
      hotelId: "",
      isHotel: false,
      places: own,
    },
  ]
    .filter((group) => group.places.length > 0)
    .map((group) => ({
      ...group,
      withoutBeds: group.places.filter(hasNoBeds).length,
    }));
}

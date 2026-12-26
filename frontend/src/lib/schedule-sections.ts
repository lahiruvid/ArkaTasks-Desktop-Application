/**
 * The rows of the Schedule on one day: what Krossbooking wants cleaned, hotel by hotel, then
 * the owner's own places. Both sections are always there.
 */

import {
  isAssigned,
  isFromKrossbooking,
  isSameDayCheckIn,
} from "@/lib/job-day";
import {
  placesByHotel,
  type HotelBook,
  type HotelPlaces,
} from "@/lib/krossbooking-hotels";
import { moveItem, type ScheduleSection } from "@/lib/place-order";
import { sortPlaces, type PlaceSort } from "@/lib/schedule-sort";
import type { Job, Property, ScheduleOrder } from "@/types/database";

export type PlaceRow = {
  place: Property;
  /** The owner can drag it. Same-day check-ins stay on top, sorted by arrival. */
  canMove: boolean;
};

/** What the heading of a hotel says about its rows. */
export type HotelHeading = {
  name: string;
  /** Empty when the name already says it. */
  hotelId: string;
  count: number;
  sameDay: number;
  withoutCleaner: number;
};

export type RowGroup = {
  key: string;
  /** Null: no heading above its rows. */
  heading: HotelHeading | null;
  rows: PlaceRow[];
};

export type Section = {
  key: ScheduleSection;
  title: string;
  count: number;
  groups: RowGroup[];
};

type ScheduleDay = {
  places: Property[];
  /** yyyy-MM-dd */
  day: string;
  sorts: Record<ScheduleSection, PlaceSort>;
  order: ScheduleOrder | undefined;
  hotels: HotelBook;
  /** The job of a place on this day, also a cleared one */
  recordOf: (placeId: string) => Job | undefined;
  /** Only a job that is planned on this day */
  activeJobOf: (placeId: string) => Job | undefined;
};

const rowsOf = (places: Property[], canMove: boolean): PlaceRow[] =>
  places.map((place) => ({ place, canMove }));

/** Same-day check-ins first, then the others as the owner sorts them. */
function hotelGroup(
  { key, name, hotelId, places }: HotelPlaces,
  { day, sorts, order, recordOf }: ScheduleDay
): RowGroup {
  const isSameDay = (p: Property) => isSameDayCheckIn(recordOf(p.id), day);
  const hasCleaner = (p: Property) => {
    const job = recordOf(p.id);
    return !!job && isAssigned(job);
  };
  const sameDay = places.filter(isSameDay);
  const others = places.filter((p) => !isSameDay(p));
  return {
    key: `hotel:${key}`,
    heading: {
      name,
      hotelId,
      count: places.length,
      sameDay: sameDay.length,
      withoutCleaner: places.filter((p) => !hasCleaner(p)).length,
    },
    rows: [
      ...rowsOf(sortPlaces(sameDay, "checkin", { jobOf: recordOf }), false),
      ...rowsOf(
        sortPlaces(others, sorts.krossbooking, {
          jobOf: recordOf,
          order: order?.krossbooking?.ids,
        }),
        true
      ),
    ],
  };
}

export function scheduleSections(schedule: ScheduleDay): Section[] {
  const { places, day, sorts, order, recordOf, activeJobOf } = schedule;
  const isListed = (p: Property) => isFromKrossbooking(p, recordOf(p.id), day);
  const listed = places.filter(isListed);
  const own = sortPlaces(
    places.filter((p) => !isListed(p)),
    sorts.own,
    { jobOf: activeJobOf, order: order?.own?.ids }
  );
  return [
    {
      key: "krossbooking",
      title: "From Krossbooking",
      count: listed.length,
      groups: placesByHotel(listed, schedule.hotels, recordOf).map((hotel) =>
        hotelGroup(hotel, schedule)
      ),
    },
    {
      key: "own",
      title: "Added by you",
      count: own.length,
      groups: [{ key: "own", heading: null, rows: rowsOf(own, true) }],
    },
  ];
}

/**
 * The places of a section after the owner moved a row within its group. What he sees in the
 * other groups becomes his own order too.
 */
export const arrangedPlaces = (
  { groups }: Section,
  groupKey: string,
  from: number,
  to: number
): string[] =>
  groups.flatMap(({ key, rows }) => {
    const ids = rows.filter((row) => row.canMove).map((row) => row.place.id);
    return key === groupKey ? moveItem(ids, from, to) : ids;
  });

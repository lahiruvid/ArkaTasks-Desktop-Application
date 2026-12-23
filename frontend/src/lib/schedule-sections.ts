/**
 * The rows of the Schedule on one day: what Krossbooking wants cleaned, then the owner's own
 * places. Both sections are always there.
 */

import { isFromKrossbooking, isSameDayCheckIn } from "@/lib/job-day";
import type { ScheduleSection } from "@/lib/place-order";
import { sortPlaces, type PlaceSort } from "@/lib/schedule-sort";
import type { Job, Property, ScheduleOrder } from "@/types/database";

export type RowGroup = {
  key: string;
  /** Above its rows. Empty: no heading. */
  heading: string;
  isUrgent: boolean;
  /** The owner can drag its rows. Same-day check-ins stay sorted by arrival. */
  canMove: boolean;
  places: Property[];
};

export type Section = {
  key: ScheduleSection;
  title: string;
  count: number;
  groups: RowGroup[];
};

export function scheduleSections({
  places,
  day,
  sorts,
  order,
  recordOf,
  activeJobOf,
}: {
  places: Property[];
  day: string;
  sorts: Record<ScheduleSection, PlaceSort>;
  order: ScheduleOrder | undefined;
  /** The job of a place on this day, also a cleared one */
  recordOf: (placeId: string) => Job | undefined;
  /** Only a job that is planned on this day */
  activeJobOf: (placeId: string) => Job | undefined;
}): Section[] {
  const isListed = (p: Property) => isFromKrossbooking(p, recordOf(p.id), day);
  const isUrgent = (p: Property) => isSameDayCheckIn(recordOf(p.id), day);
  const listed = places.filter(isListed);
  const own = places.filter((p) => !isListed(p));
  const sameDay = listed.filter(isUrgent);
  const others = listed.filter((p) => !isUrgent(p));

  const krossbooking: RowGroup[] = [
    {
      key: "same-day",
      heading: `Same-day check-in (${sameDay.length}): clean these first`,
      isUrgent: true,
      canMove: false,
      places: sortPlaces(sameDay, "checkin", { jobOf: recordOf }),
    },
    {
      key: "krossbooking",
      heading: sameDay.length > 0 ? `Other check-outs (${others.length})` : "",
      isUrgent: false,
      canMove: true,
      places: sortPlaces(others, sorts.krossbooking, {
        jobOf: recordOf,
        order: order?.krossbooking?.ids,
      }),
    },
  ];
  return [
    {
      key: "krossbooking",
      title: "From Krossbooking",
      count: listed.length,
      groups: krossbooking.filter((group) => group.places.length > 0),
    },
    {
      key: "own",
      title: "Added by you",
      count: own.length,
      groups: [
        {
          key: "own",
          heading: "",
          isUrgent: false,
          canMove: true,
          places: sortPlaces(own, sorts.own, {
            jobOf: activeJobOf,
            order: order?.own?.ids,
          }),
        },
      ],
    },
  ];
}

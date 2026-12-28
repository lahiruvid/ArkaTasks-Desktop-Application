/**
 * The places that Krossbooking wants cleaned on one day, hotel by hotel: the same ones as in the
 * Schedule, and in the same order. The owner reads it before he assigns the cleaners.
 */

import {
  isPlannedForAnotherDay,
  isRemovedFrom,
  isSameDayCheckIn,
  nextGuests,
} from "@/lib/job-day";
import { dayText } from "@/lib/krossbooking-texts";
import type { Section } from "@/lib/schedule-sections";
import type { Job, KrossbookingDetails, Property } from "@/types/database";

export type ReportPlace = {
  name: string;
  /** "10:00". Empty: Krossbooking does not give it. */
  checkOut: string;
  /** "15:00" on the day itself, "30 Dec" on another one. Empty: nobody is booked, or not known. */
  checkIn: string;
  isSameDay: boolean;
  /** The next ones. 0: not known */
  guests: number;
  /** Why this place may need no cleaning on this day. Mostly empty. */
  remark: string;
};

export type ReportHotel = { name: string; places: ReportPlace[] };

export type PlacesReport = {
  /** yyyy-MM-dd */
  day: string;
  hotels: ReportHotel[];
};

function checkInText(
  { check_in_date, check_in_time }: KrossbookingDetails,
  day: string
): string {
  if (!check_in_date) return "";
  return check_in_date === day
    ? (check_in_time ?? "not given")
    : dayText(check_in_date);
}

function placeLine(
  { name }: Property,
  job: Job | undefined,
  day: string
): ReportPlace {
  const details = job?.krossbooking;
  if (!details || isRemovedFrom(job, day))
    return {
      name,
      checkOut: "",
      checkIn: "",
      isSameDay: false,
      guests: 0,
      // What Krossbooking said before does not count any more.
      remark: details ? "No longer in Krossbooking" : "",
    };
  return {
    name,
    checkOut: details.check_out,
    checkIn: checkInText(details, day),
    isSameDay: isSameDayCheckIn(job, day),
    guests: nextGuests(job),
    remark: isPlannedForAnotherDay(job, day)
      ? `Planned for ${dayText(job.date)}`
      : "",
  };
}

/** `section`: "From Krossbooking". `jobOf` gives the job of a place on this day. */
export const placesReport = (
  day: string,
  section: Section,
  jobOf: (placeId: string) => Job | undefined
): PlacesReport => ({
  day,
  hotels: section.groups.map(({ heading, rows }) => ({
    name: heading?.name ?? "",
    places: rows.map(({ place }) => placeLine(place, jobOf(place.id), day)),
  })),
});

import { expect, it } from "vitest";
import { hotelBook } from "@/lib/krossbooking-hotels";
import { placesReport } from "@/lib/places-report";
import { scheduleSections } from "@/lib/schedule-sections";
import type { Job, KrossbookingDetails, Property } from "@/types/database";

const DAY = "2026-12-28";
const place = (id: string, extra: Partial<Property> = {}) =>
  ({
    id,
    name: `Place ${id}`,
    external_source: "krossbooking",
    ...extra,
  }) as Property;
const job = (
  id: string,
  details: Partial<KrossbookingDetails>,
  extra: Partial<Job> = {}
) =>
  ({
    property_id: id,
    date: DAY,
    status: "pending",
    job_assignments: [],
    krossbooking: {
      check_out: "10:00",
      check_in_date: null,
      check_in_time: null,
      guests: null,
      listed_on: [DAY],
      hotel_id: "demo-one",
      ...details,
    },
    ...extra,
  }) as unknown as Job;
const anna = [{ employee_id: "e_anna" }] as Job["job_assignments"];

/** The report of these jobs, as the Schedule makes it. */
function reportOf(jobs: Job[], own: Property[] = []) {
  const jobOf = (id: string) => jobs.find((j) => j.property_id === id);
  const [section] = scheduleSections({
    places: [...jobs.map((j) => place(j.property_id)), ...own],
    day: DAY,
    sorts: { krossbooking: "checkin", own: "name" },
    order: undefined,
    hotels: hotelBook({
      "demo-one": { name: "Hotel Two", updated_at: "" },
      "demo-two": { name: "Hotel One", updated_at: "" },
    }),
    recordOf: jobOf,
    activeJobOf: jobOf,
  });
  return placesReport(DAY, section, jobOf);
}
const line = (id: string, extra = {}) => ({
  name: `Place ${id}`,
  checkOut: "10:00",
  checkIn: "",
  isSameDay: false,
  guests: 0,
  remark: "",
  ...extra,
});

it("has the hotels and places of Krossbooking in the order of the Schedule", () => {
  const report = reportOf(
    [
      job("later", { check_in_date: "2026-12-30", guests: 2 }),
      job("noTime", { check_in_date: DAY, guests: 4 }),
      job("noon", { check_in_date: DAY, check_in_time: "12:00", guests: 3 }),
      job("other", { hotel_id: "demo-two", check_out: "" }),
    ],
    [place("own", { external_source: undefined })]
  );
  expect(report).toEqual({
    day: DAY,
    hotels: [
      { name: "Hotel One", places: [line("other", { checkOut: "" })] },
      {
        name: "Hotel Two",
        places: [
          line("noon", { checkIn: "12:00", isSameDay: true, guests: 3 }),
          line("noTime", { checkIn: "not given", isSameDay: true, guests: 4 }),
          line("later", { checkIn: "30 Dec", guests: 2 }),
        ],
      },
    ],
  });
});

it("says why a place may need no cleaning on this day", () => {
  const { hotels } = reportOf([
    job(
      "removed",
      { check_in_date: DAY, guests: 4, listed_on: [], removed_from: [DAY] },
      { job_assignments: anna }
    ),
    job(
      "planned",
      { check_in_date: "2026-12-30", guests: 2 },
      { date: "2026-12-29", job_assignments: anna }
    ),
  ]);
  expect(hotels[0].places).toEqual([
    // Its times and guests do not count any more.
    line("removed", { checkOut: "", remark: "No longer in Krossbooking" }),
    line("planned", {
      checkIn: "30 Dec",
      guests: 2,
      remark: "Planned for 29 Dec",
    }),
  ]);
});

it("is empty on a day without cleanings", () => {
  expect(reportOf([])).toEqual({ day: DAY, hotels: [] });
});

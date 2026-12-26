// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  dayDetails,
  emptyJob,
  followPlace,
  withDetails,
  type DayDetails,
} from "@/lib/day-details";
import { normalizeJob, normalizeProperty } from "@/lib/records";
import type { Job, KrossbookingDetails, Property } from "@/types/database";

const DAY = "2027-01-12";
const place = (extra: Partial<Property> = {}) =>
  normalizeProperty({
    id: "p1",
    name: "Casa Olivo",
    owner: "Owner One",
    size: "Bilocale",
    single_beds: 1,
    double_beds: 1,
    owner_amount: 60,
    employee_pay_amount: 25,
    single_sheet_cost: 3,
    double_sheet_cost: 5,
    extra_pillows: 2,
    pillow_cost: 1,
    extra_sheet_cost: 4,
    other_cost: 10,
    product_cost: 10,
    ...extra,
  });
/** A cleaning that has everything from its place */
const planned = (extra: Partial<Job> = {}, from = place()): Job =>
  normalizeJob({
    ...withDetails(emptyJob(from, DAY), dayDetails(undefined, from), from),
    // A tick keeps the price of a pillow only.
    single_sheet_cost: undefined,
    double_sheet_cost: undefined,
    status: "pending",
    job_assignments: [
      { id: "a1", job_id: "j1", employee_id: "e1", employee_name: "Anna" },
    ],
    ...extra,
  });
const fromKrossbooking = (guests: number): KrossbookingDetails => ({
  check_in_date: DAY,
  check_in_time: null,
  check_out: "",
  guests,
  beds_type: "",
  notes: "",
  listed_on: [DAY],
  changed_at: `${DAY}T08:00:00.000Z`,
});

describe("a change of the place reaches a cleaning that is planned", () => {
  it.each<[string, Partial<Property>, Partial<Job>]>([
    ["name", { name: "Casa Ulivo" }, { place_name: "Casa Ulivo" }],
    ["owner", { owner: "Owner Two" }, { owner_name: "Owner Two" }],
    ["size", { size: "Trilocale" }, { place_size: "Trilocale" }],
    ["price", { owner_amount: 95 }, { charged_amount: 95 }],
    ["pay", { employee_pay_amount: 30 }, { employee_pay_amount: 30 }],
    ["extra cost", { other_cost: 15, product_cost: 15 }, { product_cost: 15 }],
    ["extra sheets", { extra_sheet_cost: 6 }, { extra_sheet_cost: 6 }],
    ["single bed price", { single_sheet_cost: 4 }, { linen_cost: 11 }],
    ["double bed price", { double_sheet_cost: 7 }, { linen_cost: 12 }],
    ["pillow price", { pillow_cost: 2 }, { linen_cost: 12 }],
    ["pillows", { extra_pillows: 4 }, { extra_pillows: 4, linen_cost: 12 }],
    ["covers", { pillow_covers_single: 2 }, { pillow_covers_single: 2 }],
  ])("%s", (_, change, expected) => {
    const job = planned();
    expect(job).toMatchObject({ linen_cost: 10, product_cost: 10 });
    // The day details of the cleaning were opened and saved, or not.
    for (const saved of [
      job,
      withDetails(job, dayDetails(job, place()), place()),
    ])
      expect(followPlace(saved, place(), place(change))).toMatchObject(
        expected
      );
  });

  it("but not what the owner has set for that day", () => {
    const own = (changes: Partial<DayDetails>) =>
      withDetails(
        planned(),
        { ...dayDetails(planned(), place()), ...changes },
        place()
      );
    const next = place({
      owner_amount: 95,
      employee_pay_amount: 30,
      other_cost: 15,
      product_cost: 15,
      extra_pillows: 4,
      single_beds: 5,
    });
    expect(followPlace(own({ owner_amount: 70 }), place(), next)).toMatchObject(
      {
        charged_amount: 70,
        employee_pay_amount: 30,
        product_cost: 15,
        single_beds: 1,
      }
    );
    // Its extras and bed prices belong together.
    expect(followPlace(own({ other_cost: 77 }), place(), next)).toMatchObject({
      charged_amount: 95,
      product_cost: 77,
      extra_pillows: 2,
      linen_cost: 10,
    });
  });
});

describe("the beds of a cleaning from Krossbooking", () => {
  const noBeds = place({ single_beds: 0, double_beds: 0 });
  const twoBeds = place({ single_beds: 1, double_beds: 2 });
  const job = (extra: Partial<Job> = {}, from = noBeds) =>
    planned({ krossbooking: fromKrossbooking(4), ...extra }, from);

  it("are the ones of its place, with their pillow covers", () => {
    expect(followPlace(job(), noBeds, twoBeds)).toMatchObject({
      single_beds: 1,
      double_beds: 2,
      pillow_covers_single: 1,
      pillow_covers_double: 4,
    });
  });

  it("stay when a cleaner is assigned and they are enough", () => {
    const more = place({ single_beds: 9, double_beds: 9 });
    const enough = job({}, twoBeds);
    expect(followPlace(enough, twoBeds, more).double_beds).toBe(2);
    const nobody = job({ job_assignments: [] }, twoBeds);
    expect(followPlace(nobody, twoBeds, more).double_beds).toBe(9);
  });
});

it("a day without a job has the details of its place", () => {
  const usual = dayDetails(undefined, place());
  expect(usual).toMatchObject({ owner_amount: 60, notes: "" });
  expect(dayDetails(planned(), place())).toEqual(usual);
  expect(dayDetails(planned({ notes: "Keys" }), place()).notes).toBe("Keys");
});

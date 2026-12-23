import { describe, expect, it } from "vitest";
import { dayOverview, initials, textColorOn } from "@/lib/day-overview";
import { cleanTapKey } from "@/lib/day-progress";
import type { Employee, Job, Property } from "@/types/database";

const DATE = "2026-06-10";

const place = (id: string, extra: Partial<Property> = {}) =>
  ({
    id,
    name: `Place ${id}`,
    owner: "Owner One",
    single_beds: 1,
    double_beds: 2,
    archived: false,
    ...extra,
  }) as Property;

const job = (propertyId: string, extra: Partial<Job> = {}) =>
  ({
    id: `j_${propertyId}`,
    property_id: propertyId,
    date: DATE,
    status: "pending",
    place_name: `Place ${propertyId}`,
    owner_name: "Owner One",
    single_beds: 1,
    double_beds: 2,
    job_assignments: [
      { id: "a", job_id: "", employee_id: "e1", employee_name: "Old Name" },
    ],
    ...extra,
  }) as Job;

const anna = { id: "e1", name: "Anna Example", color_code: "#ff0000" };

const overview = (jobs: Job[], properties: Property[], tapped: string[] = []) =>
  dayOverview({
    dateKey: DATE,
    jobs,
    properties,
    employees: [anna as Employee],
    taps: new Set(tapped.map((id) => cleanTapKey(id, DATE))),
  });

describe("dayOverview", () => {
  it("counts places, cleaners, beds and cleaned places", () => {
    const day = overview(
      [job("a"), job("b", { status: "completed" }), job("c")],
      [place("a"), place("b"), place("c"), place("d", { double_beds: 5 })],
      ["c"]
    );
    expect(day).toMatchObject({
      assigned: 3,
      unassigned: 1,
      cleaned: 2,
      beds: { single: 3, double: 6, total: 9 },
    });
    expect(day.places.map((p) => [p.propertyId, p.status])).toEqual([
      ["a", "not-started"],
      ["b", "cleaned"],
      ["c", "cleaned"],
      ["d", "no-cleaner"],
    ]);
  });

  it("adds up what the owner earns and pays, and counts each cleaner once", () => {
    const day = overview(
      [
        job("a", { charged_amount: 60, employee_pay_amount: 30 }),
        job("b", { charged_amount: 80.5, employee_pay_amount: 0 }),
        job("c", {
          charged_amount: 999,
          employee_pay_amount: 999,
          status: "cancelled",
        }),
      ],
      [place("a"), place("b"), place("c")]
    );
    expect(day).toMatchObject({ earn: 140.5, pay: 30, cleaners: 1 });
  });

  it("keeps the beds that were set for a day that was cleared", () => {
    const day = overview(
      [job("a", { status: "cancelled", single_beds: 6 })],
      [place("a")]
    );
    expect(day.places[0]).toMatchObject({
      status: "no-cleaner",
      singleBeds: 6,
    });
  });

  it("uses the beds of the day, not the usual beds of the place", () => {
    const day = overview([job("a", { single_beds: 4 })], [place("a")]);
    expect(day.places[0]).toMatchObject({ singleBeds: 4, doubleBeds: 2 });
  });

  it("treats cancelled jobs and jobs without cleaners as no cleaner", () => {
    const day = overview(
      [job("a", { status: "cancelled" }), job("b", { job_assignments: [] })],
      [place("a"), place("b")]
    );
    expect(day).toMatchObject({ assigned: 0, unassigned: 2, jobs: [] });
  });

  it("shows the check-in of a place that waits for a cleaner, and puts it first", () => {
    const krossbooking = {
      check_in_time: "17:00",
      check_out: "",
      guests: 5,
      beds_type: "",
      notes: "",
      changed_at: "",
    };
    const fromKrossbooking = { external_source: "krossbooking" as const };
    const day = overview(
      [
        job("b", { krossbooking }),
        job("c", { krossbooking, job_assignments: [] }),
      ],
      [
        place("a", fromKrossbooking),
        place("b", fromKrossbooking),
        place("c", fromKrossbooking),
      ]
    );
    expect(day.places.map((p) => [p.propertyId, p.checkIn])).toEqual([
      ["c", "Check-in 17:00 · 5 guests"],
      ["a", ""],
      ["b", ""],
    ]);
  });

  it("ignores other days, and archived places without a job", () => {
    const day = overview(
      [job("a", { date: "2026-06-11" })],
      [place("a"), place("old", { archived: true })]
    );
    expect(day.places.map((p) => p.propertyId)).toEqual(["a"]);
    expect(day.assigned).toBe(0);
  });

  it("keeps a scheduled job of an archived place, with its source", () => {
    const day = overview(
      [job("a")],
      [place("a", { archived: true, external_source: "krossbooking" })]
    );
    expect(day.places[0].fromKrossbooking).toBe(true);
  });

  it("puts Krossbooking places first, each group by name", () => {
    const kb = { external_source: "krossbooking" as const };
    const day = overview(
      [job("b"), job("d")],
      [place("a"), place("b"), place("c", kb), place("d", kb)]
    );
    expect(day.places.map((p) => p.propertyId)).toEqual(["c", "d", "a", "b"]);
  });

  it("shows the employee's current name and colour", () => {
    expect(overview([job("a")], [place("a")]).places[0].cleaners).toEqual([
      { id: "e1", name: "Anna Example", color: "#ff0000" },
    ]);
  });
});

it("makes initials", () => {
  expect(initials("Anna Maria Rossi")).toBe("AR");
  expect(initials(" anna ")).toBe("A");
  expect(initials("")).toBe("?");
});

it("picks readable text for avatar colours", () => {
  expect(textColorOn("#1e3a8a")).toBe("#ffffff");
  expect(textColorOn("#fde047")).toBe("#0f172a");
});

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
    expect(day).toMatchObject({
      earn: 140.5,
      pay: 30,
      cleaners: 1,
      withoutPrice: [],
    });
  });

  it("earns the extras too, as in the reports", () => {
    const day = overview(
      [
        job("a", {
          charged_amount: 60,
          product_cost: 10,
          extra_sheet_cost: 4.5,
          extra_pillows: 2,
          pillow_cost: 1.25,
        }),
        // The price of a pillow comes from the place.
        job("b", { charged_amount: 0, extra_pillows: 3 }),
      ],
      [place("a"), place("b", { pillow_cost: 2 })]
    );
    expect(day.earn).toBe(60 + 10 + 4.5 + 2.5 + 6);
    expect(day.withoutPrice).toEqual(["Place b"]);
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

  const KB = { external_source: "krossbooking" as const };
  const checkIn = (date: string | null, time: string | null = null) => ({
    krossbooking: {
      check_in_date: date,
      check_in_time: time,
      listed_on: [DATE],
      check_out: "",
      guests: 5,
      beds_type: "",
      notes: "",
      changed_at: "",
    },
  });

  it("sorts by the next check-in, then the places without one by name", () => {
    const day = overview(
      [
        job("late", checkIn("2026-06-11", "09:00")),
        job("notime", checkIn(DATE)),
        job("early", checkIn(DATE, "14:00")),
        job("same2", checkIn(DATE, "15:00")),
        job("same1", checkIn(DATE, "15:00")),
        job("nobody", checkIn(null)),
        job("own"),
      ],
      [
        place("own"),
        ...["late", "notime", "early", "same1", "same2", "nobody"].map((id) =>
          place(id, KB)
        ),
      ]
    );
    expect(day.places.map((p) => p.propertyId)).toEqual([
      "early",
      "same1",
      "same2",
      "notime",
      "late",
      "nobody",
      "own",
    ]);
  });

  it("shows a Krossbooking place only on the days whose list has it", () => {
    const day = overview(
      [job("b", { ...checkIn(DATE), job_assignments: [] })],
      [place("a", KB), place("b", KB), place("c")]
    );
    expect(day.places.map((p) => [p.propertyId, p.fromKrossbooking])).toEqual([
      ["b", true],
      ["c", false],
    ]);
  });

  it("asks for beds until they are set or the place is cleaned", () => {
    const noBeds = { ...checkIn(DATE), single_beds: 0, double_beds: 0 };
    const day = overview(
      [job("a", noBeds), job("b", noBeds), job("c", checkIn(DATE))],
      [place("a", KB), place("b", KB), place("c", KB)],
      ["b"]
    );
    expect(day.places.map((p) => p.bedProblem)).toEqual([
      "not-set",
      null,
      null,
    ]);
  });

  it("puts same-day check-ins first, the earliest arrival on top", () => {
    const at = (date: string, time: string | null) => {
      const { krossbooking } = checkIn(date);
      return {
        krossbooking: { ...krossbooking, check_in_time: time },
      } as Partial<Job>;
    };
    const day = overview(
      [
        job("a", at("2026-06-11", "09:00")),
        job("b", at(DATE, null)),
        job("c", at(DATE, "16:00")),
        job("d", at(DATE, "14:00")),
        // An old booking that Krossbooking still names: not today, so not urgent.
        job("e", at("2026-06-09", "10:00")),
      ],
      ["a", "b", "c", "d", "e"].map((id) => place(id, KB))
    );
    expect(day.places.map((p) => [p.propertyId, p.sameDayCheckIn])).toEqual([
      ["d", true],
      ["c", true],
      ["b", true],
      ["e", false],
      ["a", false],
    ]);
  });

  it("counts a job that is planned for another day only on that day", () => {
    const day = overview(
      [
        job("a", {
          ...checkIn("2026-06-12"),
          date: "2026-06-09",
          charged_amount: 60,
        }),
      ],
      [place("a", KB)]
    );
    expect(day).toMatchObject({ assigned: 0, unassigned: 0, earn: 0 });
    expect(day.places).toMatchObject([
      { status: "not-started", plannedFor: "9 Jun" },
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

import { describe, expect, it } from "vitest";
import { cleanerMessages, companyList } from "@/lib/day-messages";
import type { Employee, Job } from "@/types/database";

const DAY = "2026-12-25";
const employee = (id: string, name: string, phone: string | null) =>
  ({ id, name, phone }) as Employee;
const employees = [
  employee("e_anna", "Anna", "390000000001"),
  employee("e_bruno", "Bruno", null),
];
const cleaner = (id: string, name = id) => ({
  id: `a_${id}`,
  job_id: "",
  employee_id: id,
  employee_name: name,
});
const job = (place_name: string, extra: Partial<Job> = {}): Job =>
  ({
    date: DAY,
    place_name,
    owner_name: "Owner One",
    status: "pending",
    single_beds: 1,
    double_beds: 2,
    employee_pay_amount: 35,
    job_assignments: [cleaner("e_anna")],
    ...extra,
  }) as Job;
const guests = (n: number | null, extra = {}) =>
  ({ krossbooking: { guests: n, ...extra } }) as Partial<Job>;
const jobs = [
  job("Casa Olivo", {
    ...guests(4),
    notes: "Keys with reception",
    job_assignments: [cleaner("e_anna"), cleaner("e_bruno")],
  }),
  job("Loft Luna", guests(1)),
  job("Not cleaned", { job_assignments: [] }),
  job("Cancelled", { status: "cancelled" }),
];
const label = "Friday, December 25";

describe("the message to a cleaner", () => {
  const [anna, bruno] = cleanerMessages(label, jobs, employees, "Example");
  // Intl puts a space that does not break before the euro sign.
  const text = (message: string) => message.replace(/\u00a0/g, " ");

  it("has their places with the number of the next guests", () => {
    expect(text(anna.message))
      .toBe(`Hi Anna, Your cleaning schedule for ${label}:

1. Casa Olivo (Owner One), 4 guests
   Beds: 1 single / 2 double
   Your pay: 17,50 €
   Team: Anna, Bruno
   Note: Keys with reception

2. Loft Luna (Owner One), 1 guest
   Beds: 1 single / 2 double
   Your pay: 35,00 €
   Team: Anna

Example`);
    expect(bruno).toMatchObject({ name: "Bruno", phone: null });
    expect(bruno.places).toHaveLength(1);
  });

  it("does not guess when the guests are not known, or nobody comes", () => {
    const titles = cleanerMessages(
      label,
      [
        job("No number", guests(null)),
        job("Nobody", guests(0)),
        job("By hand"),
      ],
      employees,
      "Example"
    )[0].places.map((p) => p.title);
    expect(titles).toEqual(
      ["No number", "Nobody", "By hand"].map((name) => `${name} (Owner One)`)
    );
  });
});

describe("the next check-in", () => {
  const lines = (
    check_in_date: string | null,
    check_in_time: string | null
  ) => {
    const next = [
      job("Casa Olivo", guests(4, { check_in_date, check_in_time })),
    ];
    const [{ places }] = cleanerMessages(label, next, employees, "Example");
    const found = places[0].details.filter((line) => /check-in/i.test(line));
    // The company reads the same line.
    for (const line of found)
      expect(companyList(label, next, employees, "Example")).toContain(line);
    return found;
  };

  it("has its date and time, and says when it is on the day of the cleaning", () => {
    expect(lines(DAY, "15:00")).toEqual(["Same-day check-in: 25 Dec, 15:00"]);
    expect(lines(DAY, null)).toEqual([
      "Same-day check-in: 25 Dec, time not given",
    ]);
    expect(lines("2026-12-27", "16:00")).toEqual(["Check-in: 27 Dec, 16:00"]);
    expect(lines("2026-12-27", null)).toEqual(["Check-in: 27 Dec"]);
  });

  it("is left out when nobody is booked, or it is not known", () => {
    expect(lines(null, null)).toEqual([]);
  });
});

describe("the list for the company", () => {
  it("has every place once, with the guests and all cleaners, without the pay", () => {
    expect(companyList(label, jobs, employees, "Example"))
      .toBe(`Example: ${label}
2 places

1. Casa Olivo, 4 guests
   Beds: 1 single / 2 double
   Team: Anna, Bruno
   Note: Keys with reception
2. Loft Luna, 1 guest
   Beds: 1 single / 2 double
   Team: Anna`);
  });

  it("is not there on a day without cleaners", () => {
    expect(companyList(label, [jobs[2]], employees, "Example")).toBeNull();
  });
});

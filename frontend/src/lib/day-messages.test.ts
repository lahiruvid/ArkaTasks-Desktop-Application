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

  it("does not guess when the guests are not known, or not coming any more", () => {
    const titles = cleanerMessages(
      label,
      [
        job("No number", guests(null)),
        job("Nobody", guests(0)),
        job("By hand"),
        job("Taken back", guests(5, { removed_from: [DAY] })),
      ],
      employees,
      "Example"
    )[0].places.map((p) => p.title);
    expect(titles).toEqual(
      ["No number", "Nobody", "By hand", "Taken back"].map(
        (name) => `${name} (Owner One)`
      )
    );
  });
});

describe("a place where guests leave and arrive on the same day", () => {
  const times = (check_out: string, check_in_time: string | null) =>
    guests(2, { check_out, check_in_time, check_in_date: DAY, same_day: true });
  const linesOf = (extra: Partial<Job>) => {
    const one = [job("Loft Luna", extra)];
    const [anna] = cleanerMessages(label, one, employees, "Example");
    const company = companyList(label, one, employees, "Example") ?? "";
    return [anna.message, company].map(
      (text) => text.split("\n").find((line) => /check-in/.test(line)) ?? ""
    );
  };

  it("has both times, for the cleaner and for the company", () => {
    const line = "   Out 10:00, same-day check-in 15:00";
    expect(linesOf(times("10:00", "15:00"))).toEqual([line, line]);
  });

  it("says when Krossbooking does not give a time", () => {
    const [noOut] = linesOf(times("", "15:00"));
    expect(noOut).toBe("   Out time not given, same-day check-in 15:00");
    const [noIn] = linesOf(times("10:00", null));
    expect(noIn).toBe("   Out 10:00, same-day check-in time not given");
  });

  it("is the only one with these times", () => {
    const later = { check_out: "10:00", check_in_time: "15:00" };
    for (const extra of [
      guests(2, { ...later, check_in_date: "2026-12-28" }),
      guests(2, { ...later, check_in_date: null }),
      { ...times("10:00", "15:00"), date: "2026-12-26" },
      {},
    ])
      expect(linesOf(extra)).toEqual(["", ""]);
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

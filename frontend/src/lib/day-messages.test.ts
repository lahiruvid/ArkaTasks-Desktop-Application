import { describe, expect, it } from "vitest";
import {
  cleanerMessages,
  companyList,
  type MessageDay,
} from "@/lib/day-messages";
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
const dayWith = (jobs: Job[], extra: Partial<MessageDay> = {}): MessageDay => ({
  label,
  jobs,
  employees,
  companyName: "Example",
  withEmojis: false,
  ...extra,
});
/** Intl puts a space that does not break before the euro sign. */
const text = (message: string | null) => message?.replace(/\u00a0/g, " ");

describe("the message to a cleaner", () => {
  const [anna, bruno] = cleanerMessages(dayWith(jobs));

  it("has the cleaners first, then place and guests, beds, pay and note", () => {
    expect(text(anna.message))
      .toBe(`Hi Anna, Your cleaning schedule for ${label}:

1. Anna, Bruno
   Casa Olivo (Owner One), 4 guests
   Beds: 1 single / 2 double
   Your pay: 17,50 €
   Note: Keys with reception

2. Anna
   Loft Luna (Owner One), 1 guest
   Beds: 1 single / 2 double
   Your pay: 35,00 €

Example`);
    expect(bruno).toMatchObject({ name: "Bruno", phone: null });
    expect(bruno.places).toHaveLength(1);
  });

  it("has the times of a same-day check-in between the place and the beds", () => {
    const [{ message }] = cleanerMessages(
      dayWith([
        job("Loft Luna", {
          ...guests(2, {
            check_out: "10:00",
            check_in_time: "15:00",
            check_in_date: DAY,
            same_day: true,
          }),
          notes: "Keys with reception",
        }),
      ])
    );
    expect(text(message)).toContain(`1. Anna
   Loft Luna (Owner One), 2 guests
   Out 10:00, same-day check-in 15:00
   Beds: 1 single / 2 double
   Your pay: 35,00 €
   Note: Keys with reception
`);
  });

  it("does not guess when the guests are not known, or not coming any more", () => {
    const titles = cleanerMessages(
      dayWith([
        job("No number", guests(null)),
        job("Nobody", guests(0)),
        job("By hand"),
        job("Taken back", guests(5, { removed_from: [DAY] })),
      ])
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
    const one = dayWith([job("Loft Luna", extra)]);
    const [anna] = cleanerMessages(one);
    const company = companyList(one) ?? "";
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
  it("has every place once, in the same order and with the pay", () => {
    expect(text(companyList(dayWith(jobs)))).toBe(`Example: ${label}
2 places

1. Anna, Bruno
   Casa Olivo, 4 guests
   Beds: 1 single / 2 double
   Pay: 35,00 € (17,50 € + 17,50 €)
   Note: Keys with reception
2. Anna
   Loft Luna, 1 guest
   Beds: 1 single / 2 double
   Pay: 35,00 €`);
  });

  it("splits the pay to the cent, as the messages to the cleaners do", () => {
    const team = ["e_anna", "e_bruno", "e_carla"].map((id) => cleaner(id));
    const day = dayWith([
      job("Casa Olivo", { employee_pay_amount: 100, job_assignments: team }),
    ]);
    expect(text(companyList(day))).toContain(
      "Pay: 100,00 € (33,34 € + 33,33 € + 33,33 €)"
    );
    expect(
      cleanerMessages(day).map(({ message }) =>
        text(/Your pay: .+/.exec(message)?.[0] ?? null)
      )
    ).toEqual(["Your pay: 33,34 €", "Your pay: 33,33 €", "Your pay: 33,33 €"]);
  });

  it("is not there on a day without cleaners", () => {
    expect(companyList(dayWith([jobs[2]]))).toBeNull();
  });
});

describe("emojis", () => {
  const plain = dayWith(jobs);
  const withEmojis = dayWith(jobs, { withEmojis: true });

  it("stand before the cleaners and before the place, in both kinds of messages", () => {
    const [{ message }] = cleanerMessages(withEmojis);
    expect(message).toContain(
      "1. 👤 Anna, Bruno\n   🏠 Casa Olivo (Owner One), 4 guests\n   Beds: "
    );
    expect(companyList(withEmojis)).toContain(
      "2. 👤 Anna\n   🏠 Loft Luna, 1 guest\n   Beds: "
    );
  });

  it("are the only difference", () => {
    const without = (message: string | null) =>
      message?.replace(/(👤|🏠) /gu, "");
    expect(cleanerMessages(withEmojis).map((m) => without(m.message))).toEqual(
      cleanerMessages(plain).map((m) => m.message)
    );
    expect(without(companyList(withEmojis))).toBe(companyList(plain));
    expect(companyList(plain)).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

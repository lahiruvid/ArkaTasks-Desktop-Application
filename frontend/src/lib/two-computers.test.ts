// @vitest-environment jsdom
/**
 * Two computers that do not always see each other's changes: one of them can be open all day
 * with old data. In the end both must have the newest value of everything, as if the owner had
 * made all changes on one computer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeAppData } from "@/lib/merge-data";
import {
  normalizeEmployee,
  normalizeJob,
  normalizeProperty,
} from "@/lib/records";
import {
  archiveEmployee,
  archiveProperty,
  flushPendingLocalWrite,
  getDefaultSchedule,
  getOwners,
  getSettings,
  invalidateStoreCache,
  leanAppData,
  readStoreSnapshot,
  saveDayDetails,
  saveDefaultScheduleFromDay,
  saveSettings,
  updateEmployee,
  updateOwnerWhatsapp,
  updateProperty,
  upsertJobForPlace,
} from "@/lib/store";
import type { AppData, Employee, Job, Property } from "@/types/database";

const START = Date.parse("2027-01-11T08:00:00Z");
const TODAY = "2027-01-11";
const TOMORROW = "2027-01-12";
const LONG_AGO = "2026-12-01T08:00:00.000Z";

const anna = normalizeEmployee({ id: "e_anna", name: "Anna" });
const bruno = normalizeEmployee({ id: "e_bruno", name: "Bruno" });
const casa = (extra: Partial<Property> = {}) =>
  normalizeProperty({
    id: "p_olivo",
    name: "Casa Olivo",
    owner: "Owner One",
    owner_amount: 60,
    employee_pay_amount: 25,
    single_beds: 1,
    double_beds: 1,
    single_sheet_cost: 3,
    double_sheet_cost: 5,
    other_cost: 2,
    product_cost: 2,
    created_at: LONG_AGO,
    updated_at: LONG_AGO,
    ...extra,
  });
const cleaning = (extra: Partial<Job> = {}): Job =>
  normalizeJob({
    id: "j_olivo",
    property_id: "p_olivo",
    date: TOMORROW,
    place_name: "Casa Olivo",
    owner_name: "Owner One",
    charged_amount: 60,
    employee_pay_amount: 25,
    single_beds: 1,
    double_beds: 1,
    linen_cost: 8,
    product_cost: 2,
    created_at: LONG_AGO,
    updated_at: LONG_AGO,
    ...extra,
  });
const everything = (parts: Partial<AppData> = {}): AppData => ({
  properties: [casa()],
  employees: [anna, bruno],
  jobs: [cleaning()],
  owners: [{ id: "o_one", name: "Owner One", whatsapp: "390000000001" }],
  default_schedule: { p_olivo: ["e_anna"] },
  settings: {
    company_name: "Example",
    whatsapp: "390000000009",
    phone_link: null,
  },
  ...parts,
});

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

let cloud: { data: AppData; at: number };

/** One computer with its own copy of the data. */
class Computer {
  private data = copy(cloud.data);
  private at = cloud.at;

  /** What the owner does here. The other computer sees it after both have synced. */
  do<T>(work: () => T): T {
    localStorage.clear();
    localStorage.setItem("dclean_v1", JSON.stringify(this.data));
    invalidateStoreCache();
    const before = JSON.stringify(this.data);
    vi.advanceTimersByTime(60_000);
    const result = work();
    flushPendingLocalWrite();
    this.data = copy(leanAppData(readStoreSnapshot()));
    if (JSON.stringify(this.data) !== before) this.at = Date.now();
    return result;
  }

  /** As `pullFromCloud`: the newer copy decides what has no time of its own. */
  pull() {
    this.sync(this.at >= cloud.at ? "local" : "cloud");
  }

  /** As `pushToCloud` after a change on this computer. */
  push() {
    this.sync("local");
  }

  private sync(prefer: "local" | "cloud") {
    vi.advanceTimersByTime(1_000);
    this.data = copy(leanAppData(mergeAppData(this.data, cloud.data, prefer)));
    this.at = Date.now();
    if (JSON.stringify(this.data) !== JSON.stringify(cloud.data))
      cloud = { data: copy(this.data), at: this.at };
  }

  get job(): Job {
    return this.do(() => readStoreSnapshot().jobs[0]);
  }

  get place(): Property {
    return this.do(() => readStoreSnapshot().properties[0]);
  }
}

const place = () => readStoreSnapshot().properties[0];
const change = (changes: Partial<Property>) =>
  updateProperty(place().id, { ...place(), ...changes });
const tick = (...employees: Employee[]) =>
  upsertJobForPlace({
    date: TOMORROW,
    property: place(),
    employeeIds: employees.map((e) => e.id),
    employees: [anna, bruno],
  });
const details = (changes: Parameters<typeof saveDayDetails>[0]["changes"]) =>
  saveDayDetails({ date: TOMORROW, property: place(), changes });

let office: Computer;
let laptop: Computer;
/** Both have uploaded, and both have seen what the other one did. */
const syncBoth = () => {
  office.push();
  laptop.push();
  office.pull();
  laptop.pull();
};

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  cloud = { data: copy(leanAppData(everything())), at: START };
  office = new Computer();
  laptop = new Computer();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a new price here, a tick there", () => {
  it.each([
    ["first the price", true],
    ["first the tick", false],
  ])("%s: the price and the cleaner stay", (_, isPriceFirst) => {
    const price = () => office.do(() => change({ owner_amount: 95 }));
    const assign = () => laptop.do(() => tick(bruno));
    if (isPriceFirst) price();
    assign();
    if (!isPriceFirst) price();
    syncBoth();
    for (const computer of [office, laptop]) {
      expect(computer.place.owner_amount).toBe(95);
      expect(computer.job).toMatchObject({
        charged_amount: 95,
        job_assignments: [{ employee_id: "e_bruno" }],
      });
    }
  });

  it("the pay, the beds, the costs and the names stay too", () => {
    office.do(() =>
      change({
        name: "Casa Ulivo",
        employee_pay_amount: 30,
        double_beds: 2,
        double_sheet_cost: 6,
        other_cost: 4,
        product_cost: 4,
      })
    );
    office.do(() => updateEmployee("e_anna", { name: "Anna Example" }));
    laptop.do(() => tick(anna));
    syncBoth();
    for (const { job } of [office, laptop])
      expect(job).toMatchObject({
        place_name: "Casa Ulivo",
        employee_pay_amount: 30,
        product_cost: 4,
        linen_cost: 3 + 6,
        job_assignments: [{ employee_name: "Anna Example" }],
      });
  });

  it("a cleaning that only the other computer knows gets the new price", () => {
    cloud.data.jobs = [];
    office = new Computer();
    laptop = new Computer();
    office.do(() => change({ owner_amount: 95 }));
    laptop.do(() => tick(anna));
    syncBoth();
    expect(office.job.charged_amount).toBe(95);
    expect(laptop.job.charged_amount).toBe(95);
  });

  it("a price for one day stays, whatever the place costs now", () => {
    laptop.do(() => details({ owner_amount: 70 }));
    office.do(() => change({ owner_amount: 95, employee_pay_amount: 30 }));
    syncBoth();
    for (const { job } of [office, laptop])
      expect(job).toMatchObject({
        charged_amount: 70,
        employee_pay_amount: 30,
      });
  });
});

describe("days that are over", () => {
  it("keep the price they had, and get the one of their own day", () => {
    const day = (date: string) => cleaning({ id: `j_${date}`, date });
    const [before, after] = ["2027-01-10", "2027-01-12"].map(day);
    cloud.data.jobs = [before, after];
    office = new Computer();
    laptop = new Computer();
    office.do(() => change({ owner_amount: 95 }));
    // Three days later: the laptop was closed, and its owner ticks at once.
    vi.setSystemTime(Date.parse("2027-01-14T08:00:00Z"));
    laptop.do(() => updateEmployee("e_bruno", { phone: "390000000002" }));
    laptop.push();
    syncBoth();
    for (const computer of [office, laptop]) {
      const prices = computer.do(() =>
        readStoreSnapshot().jobs.map((j) => [j.date, j.charged_amount])
      );
      expect(prices).toEqual([
        ["2027-01-10", 60],
        ["2027-01-12", 95],
      ]);
    }
  });

  it("keep their price when it changes again before the other computer wakes up", () => {
    const day = (date: string) => cleaning({ id: `j_${date}`, date });
    cloud.data.jobs = ["2027-01-12", "2027-01-13", "2027-01-15"].map(day);
    office = new Computer();
    laptop = new Computer();
    vi.setSystemTime(Date.parse("2027-01-13T08:00:00Z"));
    office.do(() => change({ owner_amount: 95 }));
    office.push();
    vi.setSystemTime(Date.parse("2027-01-14T08:00:00Z"));
    office.do(() => change({ owner_amount: 110 }));
    office.push();
    // The laptop has slept since the 11th. Its owner changes something before the first sync.
    laptop.do(() => updateEmployee("e_bruno", { phone: "390000000002" }));
    laptop.push();
    syncBoth();
    for (const computer of [office, laptop]) {
      const prices = computer.do(() =>
        readStoreSnapshot().jobs.map((j) => [j.date, j.charged_amount])
      );
      expect(prices).toEqual([
        ["2027-01-12", 60],
        ["2027-01-13", 95],
        ["2027-01-15", 110],
      ]);
    }
  });
});

describe("two changes of one place", () => {
  it("both stay when they are about different things", () => {
    office.do(() => change({ owner_amount: 95 }));
    laptop.do(() => change({ double_beds: 2, address: "Via Esempio 7" }));
    syncBoth();
    for (const computer of [office, laptop])
      expect(computer.place).toMatchObject({
        owner_amount: 95,
        double_beds: 2,
        beds: 3,
        address: "Via Esempio 7",
      });
  });

  it("the newest one counts when they are about the same thing", () => {
    laptop.do(() => change({ owner_amount: 80 }));
    office.do(() => change({ owner_amount: 95 }));
    laptop.push();
    office.push();
    laptop.pull();
    expect(laptop.place.owner_amount).toBe(95);
    expect(laptop.job.charged_amount).toBe(95);
  });

  it("archiving a place does not bring its old price back", () => {
    office.do(() => change({ owner_amount: 95 }));
    laptop.do(() => archiveProperty("p_olivo"));
    syncBoth();
    for (const computer of [office, laptop])
      expect(computer.place).toMatchObject({
        owner_amount: 95,
        archived: true,
      });
  });
});

describe("the details of one day", () => {
  it("stay when the other computer ticks, and take no cleaner away", () => {
    office.do(() => details({ double_beds: 3, notes: "Keys at the bar" }));
    laptop.do(() => tick(anna));
    syncBoth();
    laptop.do(() => details({ owner_amount: 70 }));
    office.do(() => tick());
    syncBoth();
    for (const { job } of [office, laptop])
      expect(job).toMatchObject({
        double_beds: 3,
        notes: "Keys at the bar",
        charged_amount: 70,
        status: "cancelled",
      });
  });

  it("the note and the beds have their own time", () => {
    office.do(() => details({ notes: "Keys at the bar" }));
    laptop.do(() => details({ single_beds: 0, double_beds: 2 }));
    syncBoth();
    for (const { job } of [office, laptop])
      expect(job).toMatchObject({ notes: "Keys at the bar", double_beds: 2 });
    office.do(() => details({ notes: "" }));
    laptop.do(() => details({ double_beds: 1 }));
    syncBoth();
    expect(laptop.job).toMatchObject({ notes: null, double_beds: 1 });
  });
});

describe("numbers, names and the default plan", () => {
  const settingsOf = (computer: Computer) => computer.do(getSettings);

  it("a WhatsApp number that was changed or taken away stays so", () => {
    office.do(() => updateOwnerWhatsapp("o_one", "390000000055"));
    office.do(() => saveSettings({ whatsapp: "390000000066" }));
    laptop.do(() => tick(anna));
    syncBoth();
    const owner = (computer: Computer) => computer.do(() => getOwners()[0]);
    expect(owner(laptop).whatsapp).toBe("390000000055");
    expect(settingsOf(laptop).whatsapp).toBe("390000000066");

    laptop.do(() => updateOwnerWhatsapp("o_one", ""));
    laptop.do(() => saveSettings({ whatsapp: null }));
    office.do(() => tick(bruno));
    syncBoth();
    for (const computer of [office, laptop]) {
      expect(owner(computer).whatsapp).toBeNull();
      expect(settingsOf(computer).whatsapp).toBeNull();
    }
  });

  it("the company name and its number can come from two computers", () => {
    office.do(() => saveSettings({ company_name: "Example Cleaning" }));
    laptop.do(() => saveSettings({ whatsapp: "390000000066" }));
    syncBoth();
    for (const computer of [office, laptop])
      expect(settingsOf(computer)).toMatchObject({
        company_name: "Example Cleaning",
        whatsapp: "390000000066",
      });
  });

  it("a new default plan is not replaced by the old one", () => {
    const planOf = (computer: Computer) => computer.do(getDefaultSchedule);
    office.do(() => {
      tick(bruno);
      saveDefaultScheduleFromDay(TOMORROW);
    });
    laptop.do(() => tick(anna));
    syncBoth();
    for (const computer of [office, laptop])
      expect(planOf(computer)).toEqual({ p_olivo: ["e_bruno"] });

    // Bruno leaves. The other computer still has him in its plan.
    office.do(() => archiveEmployee("e_bruno"));
    laptop.do(() => tick(anna));
    syncBoth();
    for (const computer of [office, laptop])
      expect(planOf(computer)).toEqual({ p_olivo: [] });
  });
});

describe("the other computer still has a version before 1.0.7", () => {
  /** It has the newest data, changes something, and saves only what it knows. */
  const olderVersion = (work: (data: AppData, now: string) => void) => {
    vi.advanceTimersByTime(60_000);
    const data = copy(cloud.data);
    work(data, new Date().toISOString());
    delete data.data_version;
    delete data.default_schedule_times;
    const records = [...data.properties, ...data.employees, ...data.owners];
    for (const record of records) delete record.field_times;
    for (const job of data.jobs) {
      delete job.details_at;
      delete job.notes_at;
      delete job.followed_at;
    }
    cloud = { data, at: Date.now() };
  };

  it("nothing is lost when it saves without the times", () => {
    office.do(() => change({ owner_amount: 95 }));
    office.do(() => details({ double_beds: 3, notes: "Keys at the bar" }));
    office.push();
    olderVersion(() => undefined);
    laptop.pull();
    laptop.do(() => change({ single_beds: 2 }));
    syncBoth();
    for (const { place: olivo, job } of [office, laptop]) {
      expect(olivo).toMatchObject({ owner_amount: 95, single_beds: 2 });
      expect(job).toMatchObject({ double_beds: 3, notes: "Keys at the bar" });
    }
  });

  it("what is changed there later is not taken back here", () => {
    office.do(() => details({ double_beds: 3, notes: "Keys at the bar" }));
    office.push();
    olderVersion(({ jobs: [job] }, now) =>
      Object.assign(job, { double_beds: 2, notes: "New keys", updated_at: now })
    );
    office.pull();
    expect(office.job).toMatchObject({ double_beds: 2, notes: "New keys" });

    office.do(() => details({ double_beds: 4 }));
    syncBoth();
    for (const { job } of [office, laptop])
      expect(job).toMatchObject({ double_beds: 4, notes: "New keys" });
  });
});

/** Numbers that look random and are the same in every run. */
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0;
    return ((state ^ (state >>> 12)) >>> 0) % below;
  };
}

it("any changes in any order: the newest value of everything, on both", () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const next = numbers(seed);
    vi.setSystemTime(START);
    cloud = { data: copy(leanAppData(everything())), at: START };
    office = new Computer();
    laptop = new Computer();
    const expected: Record<string, unknown> = {};
    for (let step = 1; step <= 25; step += 1) {
      const computer = next(2) ? office : laptop;
      const value = 100 + step;
      const cleaner = next(2) ? anna : bruno;
      const [name, work] = (
        [
          ["price", () => change({ owner_amount: value })],
          ["pay", () => change({ employee_pay_amount: value })],
          ["extra", () => change({ other_cost: value, product_cost: value })],
          ["note", () => details({ notes: `${value}` })],
          ["beds", () => details({ double_beds: value })],
          ["phone", () => updateEmployee("e_anna", { phone: `${value}` })],
          ["owner", () => updateOwnerWhatsapp("o_one", `${value}`)],
          ["company", () => saveSettings({ whatsapp: `${value}` })],
          ["cleaner", () => tick(cleaner)],
        ] as const
      )[next(9)];
      computer.do(work);
      expected[name] = name === "cleaner" ? cleaner.id : value;
      if (next(3)) computer.push();
      if (!next(4)) (next(2) ? office : laptop).pull();
    }
    syncBoth();
    for (const computer of [office, laptop]) {
      const data = computer.do(readStoreSnapshot);
      const [job] = data.jobs;
      const found: Record<string, unknown> = {
        price: data.properties[0].owner_amount,
        pay: data.properties[0].employee_pay_amount,
        extra: data.properties[0].other_cost,
        note: Number(job.notes),
        beds: job.double_beds,
        phone: Number(data.employees[0].phone),
        owner: Number(data.owners[0].whatsapp),
        company: Number(data.settings.whatsapp),
        cleaner: job.job_assignments[0]?.employee_id,
      };
      for (const [name, value] of Object.entries(expected))
        expect([seed, name, found[name]]).toEqual([seed, name, value]);
      // A cleaning costs what its place costs.
      expect([seed, job.charged_amount, job.employee_pay_amount]).toEqual([
        seed,
        found.price,
        found.pay,
      ]);
    }
    expect(copy(cloud.data)).toEqual(
      copy(office.do(() => leanAppData(readStoreSnapshot())))
    );
  }
});

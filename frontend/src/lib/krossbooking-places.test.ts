// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CleaningList, CleaningRow } from "@/lib/desktop";
import { cleaningDay } from "@/lib/cleaning-day";
import { bedProblem, isFromKrossbooking, jobsOnDay } from "@/lib/job-day";
import {
  applyCleaningLists,
  keepPlacesOfRemovedAccount,
  placeIdFor,
} from "@/lib/krossbooking-places";
import { mergeAppData } from "@/lib/merge-data";
import {
  addProperty,
  applyCloudData,
  applyScheduleTemplateToDay,
  archiveProperty,
  forgetDeleted,
  getAllEmployees,
  getAllJobs,
  getAllProperties,
  leanAppData,
  normalizeEmployee,
  normalizeProperty,
  readStoreSnapshot,
  updateJobBedsForPlace,
  updateJobStatus,
  updateProperty,
  upsertJobForPlace,
} from "@/lib/store";
import type { AppData } from "@/types/database";

const MON = "2099-06-08";
const TUE = "2099-06-09";
const WED = "2099-06-10";
const FRI = "2099-06-12";
const KEY = "kb:suite one|via esempio 1";
const anna = normalizeEmployee({ id: "e_anna", name: "Anna Example" });

/** Replaces everything on this "device". */
const replaceStoreData = (data: AppData) =>
  expect(
    applyCloudData(data, 1, { allowEmptyOverwrite: true, allowShrink: true })
  ).toBe(true);

const row = (extra: Partial<CleaningRow> = {}): CleaningRow => ({
  id: "2064",
  name: "Suite One",
  address: "Via Esempio 1",
  check_out: "",
  check_in: { date: WED, time: "17:00" },
  guests: 5,
  beds_type: "",
  beds: null,
  notes: "",
  ...extra,
});
const list = (day: string, ...rows: CleaningRow[]): CleaningList => ({
  day,
  rows,
  skipped: 0,
});
const sync = (...lists: CleaningList[]) => applyCleaningLists("first", lists);

const only = <T>(items: T[]): T => {
  expect(items).toHaveLength(1);
  return items[0];
};
const place = () => only(getAllProperties());
const job = () => only(getAllJobs());
const shownOn = (day: string) =>
  [...jobsOnDay(getAllJobs(), day).values()].map((j) => j.id);
const assignAnna = (date: string, jobId?: string) =>
  upsertJobForPlace({
    date,
    property: place(),
    employeeIds: [anna.id],
    employees: [anna],
    jobId,
  });

beforeEach(() => {
  localStorage.clear();
  replaceStoreData({
    properties: [],
    employees: [anna],
    jobs: [],
    owners: [],
    default_schedule: {},
    settings: {},
  } as unknown as AppData);
});

describe("places", () => {
  it("adds a new place with the owner's fields left empty", () => {
    expect(sync(list(MON, row()))).toEqual({
      places: 1,
      newPlaces: 1,
      added: 1,
      changed: 0,
      moved: 0,
      removed: 0,
      jobs: { [MON]: 1 },
    });
    expect(place()).toMatchObject({
      id: placeIdFor(KEY),
      name: "Suite One",
      address: "Via Esempio 1",
      owner: "",
      owner_amount: 0,
      single_beds: 0,
      external_source: "krossbooking",
      external_key: KEY,
      external_account: "first",
    });
  });

  it("the same room and address with another ID on another day is one place", () => {
    sync(list(MON, row({ id: "2064" })));
    sync(list(TUE, row({ id: "2200" })));
    expect(place().external_key).toBe(KEY);
  });

  it("ignores extra spaces and capital letters", () => {
    sync(list(MON, row()));
    sync(list(TUE, row({ name: " suite   ONE ", address: "via esempio 1 " })));
    expect(place()).toMatchObject({ name: "Suite One" });
  });

  it("two rooms at one address are two places", () => {
    sync(list(MON, row(), row({ name: "Suite Two" })));
    expect(getAllProperties()).toHaveLength(2);
  });

  it("finds a place that the owner added by hand, and keeps it his", () => {
    addProperty(
      normalizeProperty({
        id: "p_1",
        name: "suite one",
        address: "VIA ESEMPIO 1",
        double_beds: 3,
      })
    );
    expect(sync(list(MON, row())).newPlaces).toBe(0);
    expect(place()).toMatchObject({
      id: "p_1",
      name: "suite one",
      double_beds: 3,
      external_key: KEY,
    });
    expect(place().external_source).toBeUndefined();
    expect(job()).toMatchObject({ property_id: "p_1", double_beds: 3 });
  });

  it("keeps a new name and address of the owner, and still finds the place", () => {
    sync(list(MON, row()));
    updateProperty(place().id, {
      ...place(),
      name: "My suite",
      address: "Via Nuova 2",
    });
    expect(sync(list(TUE, row())).newPlaces).toBe(0);
    expect(place()).toMatchObject({ name: "My suite", address: "Via Nuova 2" });
  });

  it("finds a place of version 1.0.1, which was linked by ID", () => {
    addProperty(
      normalizeProperty({
        id: "kb_old",
        name: "Suite One",
        address: "Via Esempio 1",
        owner: "Owner One",
        external_source: "krossbooking",
        external_key: "kb:demo-hotel:101",
      })
    );
    sync(list(MON, row()));
    expect(place()).toMatchObject({
      id: "kb_old",
      owner: "Owner One",
      external_key: KEY,
      external_account: "first",
    });
  });

  it("a row without address belongs to the only place with that name", () => {
    sync(list(MON, row()));
    expect(sync(list(MON, row({ address: "" }))).newPlaces).toBe(0);
    expect(place().address).toBe("Via Esempio 1");
  });

  it("does not archive or change a place or job that is missing from today's list", () => {
    const today = cleaningDay();
    sync(list(today, row(), row({ name: "Suite Two" })));
    const before = JSON.stringify(readStoreSnapshot());
    sync(list(today, row()));
    sync(list(today));
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
  });

  it("a place the owner archived stays archived and gets no job", () => {
    sync(list(MON));
    addProperty(
      normalizeProperty({ name: "Suite One", address: "Via Esempio 1" })
    );
    archiveProperty(place().id);
    sync(list(MON, row()));
    expect(place().archived).toBe(true);
    expect(getAllJobs()).toHaveLength(0);
  });

  it("the edit form, which sends no link, keeps it", () => {
    sync(list(MON, row()));
    const form = { ...place(), owner: "Owner One" };
    delete form.external_source;
    delete form.external_key;
    delete form.external_account;
    updateProperty(form.id, form);
    expect(place()).toMatchObject({
      owner: "Owner One",
      external_source: "krossbooking",
      external_key: KEY,
    });
  });
});

describe("several accounts", () => {
  it("the same room and address in two accounts is one place and one job", () => {
    sync(list(MON, row()));
    const before = JSON.stringify(readStoreSnapshot());
    applyCleaningLists("second", [list(MON, row({ id: "9" }))]);
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
    expect(place().external_account).toBe("first");
    expect(job().krossbooking?.account_id).toBe("first");
  });

  it("removing an account keeps its places and jobs, as the owner's own", () => {
    sync(list(MON, row()));
    applyCleaningLists("second", [list(MON, row({ name: "Suite Two" }))]);
    const before = readStoreSnapshot();
    keepPlacesOfRemovedAccount("second");
    expect(getAllJobs()).toHaveLength(2);
    const sources = getAllProperties().map((p) => [p.name, p.external_source]);
    expect(sources).toEqual([
      ["Suite One", "krossbooking"],
      ["Suite Two", undefined],
    ]);
    // Another device still has the old copy: the newer one wins.
    const merged = mergeAppData(before, readStoreSnapshot());
    expect(
      merged.properties.find((p) => p.name === "Suite Two")?.external_source
    ).toBeUndefined();
  });
});

describe("jobs", () => {
  it("sits on the day of the list and says when the next guests come", () => {
    sync(
      list(MON, row({ check_out: "10:00", beds_type: "sofa", notes: "Cot" }))
    );
    expect(job()).toMatchObject({
      property_id: place().id,
      date: MON,
      status: "pending",
      job_assignments: [],
      notes: null,
      krossbooking: {
        check_in_date: WED,
        check_in_time: "17:00",
        listed_on: [MON],
        check_out: "10:00",
        guests: 5,
        beds_type: "sofa",
        notes: "Cot",
        row_id: "2064",
      },
    });
    expect(shownOn(MON)).toHaveLength(1);
    expect(shownOn(WED)).toHaveLength(0);
    expect(getAllEmployees()).toHaveLength(1);
  });

  it("the same lists again make no doubles and change nothing", () => {
    const both = [
      list(MON, row(), row({ name: "Suite Two" })),
      list(TUE, row({ id: "77" })),
    ];
    sync(...both);
    const before = JSON.stringify(readStoreSnapshot());
    expect(sync(...both)).toMatchObject({ newPlaces: 0, added: 0, changed: 0 });
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
  });

  it("in the lists of two days it is one job that shows on both", () => {
    sync(list(MON, row()));
    sync(list(TUE, row({ id: "2200" })));
    expect(job()).toMatchObject({
      date: MON,
      krossbooking: { listed_on: [MON, TUE], row_id: "2064" },
    });
    expect(shownOn(MON)).toEqual(shownOn(TUE));
  });

  it("another next check-in is another job", () => {
    sync(list(MON, row({ check_in: { date: MON, time: "15:00" } })));
    sync(list(TUE, row({ check_in: { date: FRI, time: null } })));
    expect(getAllJobs().map((j) => j.krossbooking?.check_in_date)).toEqual([
      MON,
      FRI,
    ]);
    expect(shownOn(MON)).not.toEqual(shownOn(TUE));
  });

  it("two check-ins in one list: the earlier one shows first", () => {
    sync(
      list(
        MON,
        row({ check_in: { date: FRI, time: null } }),
        row({ check_in: { date: MON, time: "15:00" } })
      )
    );
    const early = getAllJobs().find(
      (j) => j.krossbooking?.check_in_date === MON
    );
    expect(shownOn(MON)).toEqual([early?.id]);
  });

  it("guests who change the date leave one job on that day", () => {
    sync(list(MON, row()));
    sync(list(MON, row({ check_in: { date: FRI, time: "15:00" } })));
    const shown = getAllJobs().find((j) => j.id === shownOn(MON)[0]);
    expect(shown?.krossbooking?.check_in_date).toBe(FRI);
  });

  it("a cleaned job does not show again", () => {
    sync(list(MON, row()), list(TUE, row()));
    assignAnna(MON, job().id);
    updateJobStatus(job().id, "completed");
    sync(list(MON, row()), list(TUE, row()));
    expect(shownOn(MON)).toHaveLength(1);
    expect(shownOn(TUE)).toHaveLength(0);
    expect(getAllJobs()).toHaveLength(1);
  });

  it("a cleaner's tap counts as cleaned too", () => {
    sync(list(MON, row()), list(TUE, row()));
    assignAnna(MON, job().id);
    const taps = new Set([`${place().id}|${MON}`]);
    expect(jobsOnDay(getAllJobs(), TUE, taps).size).toBe(0);
    expect(jobsOnDay(getAllJobs(), MON, taps).size).toBe(1);
  });

  it("a place without next check-in has one job until it gets a booking", () => {
    sync(list(MON, row({ check_in: null, guests: null })));
    sync(list(TUE, row({ check_in: null, guests: null })));
    expect(job().krossbooking).toMatchObject({
      check_in_date: null,
      listed_on: [MON, TUE],
    });
    sync(list(TUE, row()));
    expect(job().krossbooking).toMatchObject({ check_in_date: WED, guests: 5 });
  });

  it("ticking a cleaner on another listed day moves the one job there", () => {
    sync(list(MON, row()), list(TUE, row()));
    assignAnna(TUE, job().id);
    expect(job()).toMatchObject({ date: TUE, job_assignments: [{}] });
    sync(list(MON, row()), list(TUE, row()));
    expect(job().date).toBe(TUE);
  });

  it("new details keep cleaner, tick, price and the owner's note", () => {
    sync(list(MON, row()));
    assignAnna(MON);
    updateJobStatus(job().id, "completed");
    const before = job();
    expect(sync(list(MON, row({ guests: 3 }))).changed).toBe(1);
    expect(job().krossbooking?.guests).toBe(3);
    expect({ ...job(), krossbooking: null }).toEqual({
      ...before,
      krossbooking: null,
    });
  });

  it("uses a job the owner already made for that place and day", () => {
    addProperty(
      normalizeProperty({ name: "Suite One", address: "Via Esempio 1" })
    );
    assignAnna(MON);
    expect(sync(list(MON, row()))).toMatchObject({ added: 0, changed: 1 });
    expect(job().job_assignments).toHaveLength(1);
  });

  it("clearing the cleaners keeps the job in the list", () => {
    sync(list(MON, row()));
    assignAnna(MON);
    upsertJobForPlace({
      date: MON,
      property: place(),
      employeeIds: [],
      employees: [],
    });
    expect(job()).toMatchObject({
      status: "cancelled",
      krossbooking: { guests: 5 },
    });
    expect(shownOn(MON)).toHaveLength(1);
  });

  it("applying a default leaves places alone that are not in the list", () => {
    sync(list(MON, row()));
    const template = { [place().id]: [anna.id] };
    applyScheduleTemplateToDay(FRI, template);
    expect(job().job_assignments).toHaveLength(0);
    applyScheduleTemplateToDay(MON, template);
    expect(job()).toMatchObject({ date: MON, job_assignments: [{}] });
  });
});

describe("beds", () => {
  it("asks for beds until the owner sets them on the job", () => {
    sync(list(MON, row()));
    expect(bedProblem(job())).toBe("not-set");
    updateJobBedsForPlace({
      date: MON,
      propertyId: place().id,
      singleBeds: 2,
      doubleBeds: 2,
    });
    expect(bedProblem(job())).toBeNull();
    expect(place()).toMatchObject({ single_beds: 0, double_beds: 0 });
    sync(list(MON, row({ beds: { single: 1, double: 0 }, beds_type: "1" })));
    expect(job()).toMatchObject({ single_beds: 2, double_beds: 2 });
  });

  it("default beds and prices reach the job that waits, and new jobs", () => {
    sync(list(MON, row()));
    updateProperty(place().id, {
      ...place(),
      single_beds: 1,
      double_beds: 2,
      owner_amount: 70,
      employee_pay_amount: 30,
    });
    sync(list(TUE, row({ check_in: { date: FRI, time: null } })));
    for (const j of getAllJobs())
      expect(j).toMatchObject({
        single_beds: 1,
        double_beds: 2,
        charged_amount: 70,
        employee_pay_amount: 30,
      });
  });

  it("takes clear beds from the list, and only shows unclear ones", () => {
    sync(
      list(
        MON,
        row({ beds_type: "2 double", beds: { single: 0, double: 2 } }),
        row({ name: "Suite Two", beds_type: "2 sofa?" })
      )
    );
    const [one, two] = getAllJobs();
    expect(one).toMatchObject({ double_beds: 2, pillow_covers_double: 4 });
    expect(bedProblem(one)).toBe("too-few");
    expect(two.krossbooking?.beds_type).toBe("2 sofa?");
    expect(bedProblem(two)).toBe("not-set");
  });

  it("does not ask when nobody is coming or the number is unknown", () => {
    sync(
      list(MON, row({ guests: null }), row({ name: "Suite Two", guests: 0 }))
    );
    expect(getAllJobs().map((j) => bedProblem(j))).toEqual([null, null]);
  });
});

describe("beds that do not fit the guests", () => {
  const setBeds = (singleBeds: number, doubleBeds: number) =>
    updateJobBedsForPlace({
      date: MON,
      propertyId: place().id,
      singleBeds,
      doubleBeds,
    });

  it("are too few until the owner sets enough on the job", () => {
    sync(list(MON, row({ guests: 6 })));
    setBeds(1, 2);
    expect(bedProblem(job())).toBe("too-few");
    setBeds(0, 3);
    expect(bedProblem(job())).toBeNull();
    setBeds(2, 3);
    expect(bedProblem(job())).toBeNull();
  });

  it("or as the place's default, also when a cleaner is assigned", () => {
    sync(list(MON, row({ guests: 6 })));
    const setDefault = (single_beds: number, double_beds: number) =>
      updateProperty(place().id, { ...place(), single_beds, double_beds });
    setDefault(1, 2);
    assignAnna(MON, job().id);
    expect(bedProblem(job())).toBe("too-few");
    setDefault(2, 2);
    expect(bedProblem(job())).toBeNull();
    // Enough beds on the day: a new default leaves them alone.
    setDefault(9, 9);
    expect(job()).toMatchObject({ single_beds: 2, double_beds: 2 });
  });

  it("are not checked without a number of guests, or when it is cleaned", () => {
    sync(list(MON, row({ guests: null })));
    setBeds(1, 0);
    expect(bedProblem(job())).toBeNull();
    sync(list(MON, row({ guests: 6 })));
    expect(bedProblem(job())).toBe("too-few");
    assignAnna(MON, job().id);
    updateJobStatus(job().id, "completed");
    expect(bedProblem(job())).toBeNull();
  });
});

describe("a coming day whose list changes", () => {
  const two = () => row({ name: "Suite Two" });
  const jobOf = (name: string) =>
    only(getAllJobs().filter((j) => j.place_name === name));
  const listedPlaces = (day: string) =>
    [...jobsOnDay(getAllJobs(), day).values()]
      .filter((j) => isFromKrossbooking(j.properties, j, day))
      .map((j) => j.place_name)
      .sort();

  it("gets the new job, and loses one that nobody was assigned to", () => {
    sync(list(MON, row()));
    expect(sync(list(MON, two()))).toMatchObject({ added: 1, removed: 0 });
    expect(listedPlaces(MON)).toEqual(["Suite Two"]);
    // It comes back with the next list, as the same job.
    sync(list(MON, row(), two()));
    expect(listedPlaces(MON)).toEqual(["Suite One", "Suite Two"]);
    expect(getAllJobs()).toHaveLength(2);
  });

  it("keeps and marks a job with a cleaner", () => {
    sync(list(MON, row()));
    assignAnna(MON, job().id);
    expect(sync(list(MON))).toMatchObject({ removed: 1 });
    expect(job()).toMatchObject({
      status: "pending",
      job_assignments: [{ employee_name: "Anna Example" }],
      krossbooking: { removed_from: [MON], listed_on: [] },
    });
    expect(listedPlaces(MON)).toEqual(["Suite One"]);
    expect(bedProblem(job())).toBeNull();
    const before = JSON.stringify(readStoreSnapshot());
    expect(sync(list(MON))).toMatchObject({ removed: 0 });
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);

    // Krossbooking has it again: the mark goes away.
    sync(list(MON, row()));
    expect(job().krossbooking).toMatchObject({
      removed_from: [],
      listed_on: [MON],
    });
  });

  it("leaves the other day and the other account alone", () => {
    sync(list(MON, row()), list(TUE, row()));
    applyCleaningLists("second", [list(TUE, two())]);
    sync(list(MON, row()), list(TUE));
    expect(listedPlaces(MON)).toEqual(["Suite One"]);
    expect(listedPlaces(TUE)).toEqual(["Suite Two"]);
  });

  it("changes nothing when rows of the list could not be read", () => {
    sync(list(MON, row()));
    sync({ ...list(MON), skipped: 1 });
    expect(listedPlaces(MON)).toEqual(["Suite One"]);
  });

  it("gives a planned job its new next guests", () => {
    sync(list(MON, row()));
    assignAnna(MON, job().id);
    sync(list(MON, row({ check_in: { date: FRI, time: "15:00" }, guests: 2 })));
    expect(job()).toMatchObject({
      date: MON,
      job_assignments: [{}],
      krossbooking: { check_in_date: FRI, guests: 2, listed_on: [MON] },
    });
  });
});

describe("check-outs", () => {
  it("make the job on their own day; the arrival day alone has none", () => {
    // The guests leave on Monday and the next ones arrive on Wednesday.
    sync(list(MON, row()), list(WED));
    expect(shownOn(MON)).toHaveLength(1);
    expect(shownOn(WED)).toHaveLength(0);
    expect(getAllJobs()).toHaveLength(1);
  });
});

describe("a place that was deleted permanently", () => {
  const remove = () => {
    sync(list(MON, row()));
    sync(list(MON));
    archiveProperty(place().id);
    forgetDeleted("places", place().id);
    expect(getAllProperties()).toEqual([]);
  };

  it("does not come back by itself", () => {
    remove();
    sync(list(MON));
    sync(list(TUE, row({ name: "Suite Two" })));
    expect(place().name).toBe("Suite Two");
  });

  it("comes back with a later list, as a new place without beds", () => {
    remove();
    expect(sync(list(TUE, row()))).toMatchObject({ newPlaces: 1, added: 1 });
    expect(place().id).toBe(`${placeIdFor(KEY)}_2`);
    expect(place().archived).toBe(false);
    const listed = only([...jobsOnDay(getAllJobs(), TUE).values()]);
    expect(listed.property_id).toBe(place().id);
    expect(bedProblem(listed)).toBe("not-set");
    // The next sync finds the new one.
    expect(sync(list(TUE, row()))).toMatchObject({ newPlaces: 0, added: 0 });
  });
});

describe("jobs of version 1.0.1, on the check-in day", () => {
  const old = (extra = {}) => ({
    ...readStoreSnapshot().jobs[0],
    date: WED,
    krossbooking: {
      check_in_time: "17:00",
      check_out: "",
      guests: 5,
      beds_type: "",
      notes: "",
      changed_at: `${MON}T10:00:00.000Z`,
    },
    ...extra,
  });

  it("move to the day of their sync, and the message counts them", () => {
    sync(list(MON, row()));
    replaceStoreData({ ...readStoreSnapshot(), jobs: [old()] });
    expect(sync(list(MON, row()))).toMatchObject({ added: 0, moved: 1 });
    expect(job()).toMatchObject({
      date: MON,
      krossbooking: { check_in_date: WED, listed_on: [MON] },
    });
  });

  it("stay where they are when they have a cleaner", () => {
    sync(list(MON, row()));
    assignAnna(MON);
    replaceStoreData({ ...readStoreSnapshot(), jobs: [old()] });
    expect(sync(list(MON, row())).moved).toBe(0);
    expect(job().date).toBe(WED);
    expect(shownOn(MON)).toEqual(shownOn(WED));
  });
});

describe("two devices", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a sync never removes a cleaner assigned on the other device", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    sync(list(MON, row()));
    const start = readStoreSnapshot();
    assignAnna(MON);
    const phone = readStoreSnapshot();

    // The laptop syncs an hour later and has not seen the new cleaner.
    vi.setSystemTime(Date.now() + 3_600_000);
    replaceStoreData(start);
    sync(list(MON, row({ guests: 2 })));
    const laptop = readStoreSnapshot();

    for (const merged of [
      mergeAppData(phone, laptop),
      mergeAppData(laptop, phone),
    ]) {
      const result = only(merged.jobs);
      expect(result.job_assignments).toHaveLength(1);
      expect(result.krossbooking?.guests).toBe(2);
    }
  });

  it("make one place and one job, and the owner's prices win", () => {
    sync(list(MON, row()));
    updateProperty(place().id, { ...place(), owner_amount: 70 });
    const first = readStoreSnapshot();

    replaceStoreData({ ...first, properties: [], jobs: [] });
    sync(list(MON, row()));
    const second = readStoreSnapshot();

    for (const merged of [
      mergeAppData(first, second),
      mergeAppData(second, first),
    ]) {
      expect(only(merged.properties).owner_amount).toBe(70);
      expect(merged.jobs).toHaveLength(1);
    }
  });

  it("a merge keeps two jobs of one place and day for different guests", () => {
    sync(list(MON, row(), row({ check_in: { date: FRI, time: null } })));
    const data = readStoreSnapshot();
    expect(mergeAppData(data, data).jobs).toHaveLength(2);
  });

  it("the upload to the cloud holds the link, address and details", () => {
    sync(list(MON, row()));
    const uploaded = JSON.parse(
      JSON.stringify(leanAppData(readStoreSnapshot()))
    ) as AppData;
    replaceStoreData(uploaded);
    expect(place()).toMatchObject({
      external_key: KEY,
      address: "Via Esempio 1",
    });
    expect(job().krossbooking).toMatchObject({
      check_in_date: WED,
      listed_on: [MON],
    });
  });
});

it("gives every key its own stable place id", () => {
  const ids = new Set(
    Array.from({ length: 5000 }, (_, i) => placeIdFor(`kb:room ${i}|street`))
  );
  expect(ids.size).toBe(5000);
});

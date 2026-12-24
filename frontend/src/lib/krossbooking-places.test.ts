// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CleaningList, CleaningRow } from "@/lib/desktop";
import { cleaningDay } from "@/lib/cleaning-day";
import {
  bedProblem,
  isFromKrossbooking,
  isSameDayCheckIn,
  jobsOnDay,
} from "@/lib/job-day";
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
  room_id: "13",
  guests_leaving: 2,
  same_day: false,
  is_listed: true,
  next_known: true,
  ...extra,
});
/** The same room when only the cleaning page has it. */
const pageOnly = (extra: Partial<CleaningRow> = {}): CleaningRow =>
  row({
    id: "",
    address: "",
    check_in: null,
    guests: null,
    is_listed: false,
    next_known: false,
    ...extra,
  });
/** Another room at the same address */
const suiteTwo = (extra: Partial<CleaningRow> = {}): CleaningRow =>
  row({ name: "Suite Two", room_id: "14", ...extra });
const list = (day: string, ...rows: CleaningRow[]): CleaningList => ({
  day,
  rows,
  skipped: 0,
  not_found: [],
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
      external_room_id: "13",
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

  it("is found by its room number after Krossbooking changed name and address", () => {
    sync(list(MON, row()));
    const renamed = row({ name: "Suite Uno Bis", address: "Via Nuova 9" });
    expect(sync(list(TUE, renamed)).newPlaces).toBe(0);
    expect(place()).toMatchObject({ name: "Suite One", external_key: KEY });
  });

  it("without a room number gets it with the next sync, once", () => {
    sync(list(MON, row()));
    const { external_room_id: _none, ...older } = place();
    replaceStoreData({ ...readStoreSnapshot(), properties: [older] });
    expect(place().external_room_id).toBeUndefined();
    expect(sync(list(MON, row())).newPlaces).toBe(0);
    expect(place()).toMatchObject({ id: older.id, external_room_id: "13" });
    const before = JSON.stringify(readStoreSnapshot());
    sync(list(MON, row()));
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
  });

  it("two rooms at one address are two places", () => {
    sync(list(MON, row(), suiteTwo()));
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

  it("a room without address belongs to the only place with that name", () => {
    // Added by hand, and one of an older version without a room number.
    const known = [
      normalizeProperty({
        id: "p_1",
        name: "suite one",
        address: "Via Mia 3",
      }),
      normalizeProperty({
        id: "kb_old",
        name: "Suite Two",
        address: "Via Esempio 1",
        external_source: "krossbooking",
        external_key: "kb:demo-hotel:101",
      }),
    ];
    known.forEach(addProperty);
    const suites = [pageOnly(), pageOnly({ name: "Suite Two", room_id: "14" })];
    expect(sync(list(MON, ...suites)).newPlaces).toBe(0);
    expect(
      getAllProperties().map((p) => [p.id, p.address, p.external_room_id])
    ).toEqual([
      ["p_1", "Via Mia 3", "13"],
      ["kb_old", "Via Esempio 1", "14"],
    ]);
  });

  it("a room without address is a new place when the name is not clear", () => {
    const suite = (id: string, address: string) =>
      normalizeProperty({ id, name: "Suite One", address });
    addProperty(suite("p_1", "Via Mia 3"));
    addProperty(suite("p_2", "Via Mia 4"));
    expect(sync(list(MON, pageOnly())).newPlaces).toBe(1);
    expect(sync(list(MON, pageOnly())).newPlaces).toBe(0);
    expect(getAllProperties()).toHaveLength(3);
  });

  it("another number or account with the same name is another room", () => {
    sync(list(MON, pageOnly()));
    expect(sync(list(MON, pageOnly({ room_id: "99" }))).newPlaces).toBe(1);
    const second = [list(MON, pageOnly({ room_id: "7" }))];
    expect(applyCleaningLists("second", second).newPlaces).toBe(1);
    expect(applyCleaningLists("second", second).newPlaces).toBe(0);
    expect(
      getAllProperties().map((p) => [p.external_account, p.external_room_id])
    ).toEqual([
      ["first", "13"],
      ["first", "99"],
      ["second", "7"],
    ]);
  });

  it("gets the address with the first list that has it, once", () => {
    sync(list(MON, pageOnly()));
    expect(place().address).toBe("");
    sync(list(TUE, row()));
    expect(place()).toMatchObject({
      address: "Via Esempio 1",
      external_key: KEY,
    });
    // The owner removes it: it stays away.
    updateProperty(place().id, { ...place(), address: "" });
    sync(list(TUE, row()));
    expect(place().address).toBe("");
  });

  it("keeps the address that the owner wrote before the list had one", () => {
    sync(list(MON, pageOnly()));
    updateProperty(place().id, { ...place(), address: "Via Mia 3" });
    sync(list(TUE, row()));
    expect(place().address).toBe("Via Mia 3");
  });

  it("does not archive or change a place or job that is missing from today's list", () => {
    const today = cleaningDay();
    sync(list(today, row(), suiteTwo()));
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

  it("the same room number in two accounts is two places", () => {
    sync(list(MON, row()));
    applyCleaningLists("second", [
      list(MON, row({ name: "Loft", address: "Via Esempio 7" })),
    ]);
    expect(getAllProperties().map((p) => p.name)).toEqual([
      "Loft",
      "Suite One",
    ]);
  });

  it("removing an account keeps its places and jobs, as the owner's own", () => {
    sync(list(MON, row()));
    applyCleaningLists("second", [list(MON, suiteTwo())]);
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
    const both = [list(MON, row(), suiteTwo()), list(TUE, row({ id: "77" }))];
    sync(...both);
    const before = JSON.stringify(readStoreSnapshot());
    expect(sync(...both)).toMatchObject({ newPlaces: 0, added: 0, changed: 0 });
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
  });

  it("guests who leave on two days are two cleanings, also with the same next check-in", () => {
    // On Monday the next guests are the ones of Friday. Then somebody books one night.
    sync(list(MON, row({ check_in: { date: FRI, time: null } })));
    assignAnna(MON);
    updateJobStatus(job().id, "completed");
    sync(list(WED, row({ check_in: { date: FRI, time: null } })));
    expect(getAllJobs().map((j) => [j.date, j.status])).toEqual([
      [MON, "completed"],
      [WED, "pending"],
    ]);
    expect(shownOn(WED)).not.toEqual(shownOn(MON));
  });

  it("without a next check-in, two days are two cleanings as well", () => {
    const nobody = row({ check_in: null, guests: null });
    sync(list(MON, nobody), list(TUE, nobody));
    expect(getAllJobs().map((j) => j.date)).toEqual([MON, TUE]);
  });

  it("guests who change the date leave one job on that day", () => {
    sync(list(MON, row()));
    sync(list(MON, row({ check_in: { date: FRI, time: "15:00" } })));
    expect(job().krossbooking?.check_in_date).toBe(FRI);
  });

  it("a cleaned job stays the only one of its day", () => {
    sync(list(MON, row()));
    assignAnna(MON);
    updateJobStatus(job().id, "completed");
    sync(list(MON, row()));
    expect(job().status).toBe("completed");
  });

  it("a cleaning that the owner moved to another day stays there", () => {
    sync(list(MON, row()));
    assignAnna(TUE, job().id);
    expect(job()).toMatchObject({ date: TUE, job_assignments: [{}] });
    sync(list(MON, row()), list(TUE));
    expect(job()).toMatchObject({
      date: TUE,
      krossbooking: { listed_on: [MON] },
    });
  });

  it("a turnover is marked as same-day, as the cleaning page says", () => {
    const today = { date: MON, time: "15:00" };
    sync(
      list(
        MON,
        row({ check_in: today, same_day: true }),
        suiteTwo({ check_in: today, same_day: false })
      )
    );
    expect(getAllJobs().map((j) => isSameDayCheckIn(j, MON))).toEqual([
      true,
      false,
    ]);
    expect(getAllJobs()[0].krossbooking?.guests_leaving).toBe(2);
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

describe("a room that is only on the cleaning page", () => {
  it("is a job, and does not say that nobody is booked", () => {
    sync(list(MON, pageOnly({ guests_leaving: 1 })));
    expect(job()).toMatchObject({ date: MON, status: "pending" });
    expect(job().krossbooking).toEqual({
      check_in_date: null,
      check_in_time: null,
      next_unknown: true,
      check_out: "",
      guests: null,
      beds_type: "",
      notes: "",
      guests_leaving: 1,
      same_day: false,
      listed_on: [MON],
      account_id: "first",
      changed_at: expect.any(String),
    });
    expect(shownOn(MON)).toHaveLength(1);
    const before = JSON.stringify(readStoreSnapshot());
    expect(sync(list(MON, pageOnly({ guests_leaving: 1 })))).toMatchObject({
      added: 0,
      changed: 0,
    });
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
  });

  it("takes everything from the first list that has it", () => {
    sync(list(MON, pageOnly()));
    sync(list(MON, row({ check_out: "10:00", notes: "Cot" })));
    const { krossbooking } = job();
    expect(krossbooking).toMatchObject({
      check_in_date: WED,
      check_in_time: "17:00",
      guests: 5,
      check_out: "10:00",
      notes: "Cot",
      row_id: "2064",
    });
    expect(krossbooking?.next_unknown).toBeUndefined();
  });

  it("learns that nobody is booked, which is not the same as unknown", () => {
    sync(list(MON, pageOnly()));
    sync(list(MON, row({ check_in: null, guests: null })));
    expect(job().krossbooking?.check_in_date).toBeNull();
    expect(job().krossbooking?.next_unknown).toBeUndefined();
  });

  it("keeps what an earlier list said", () => {
    sync(list(MON, row({ check_out: "10:00", beds_type: "sofa" })));
    const before = JSON.stringify(readStoreSnapshot());
    expect(sync(list(MON, pageOnly())).changed).toBe(0);
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
    // The page knows newer guests.
    const newer = { check_in: { date: FRI, time: null }, next_known: true };
    sync(list(MON, pageOnly({ ...newer, guests: 3 })));
    expect(job().krossbooking).toMatchObject({
      check_in_date: FRI,
      check_in_time: null,
      guests: 3,
      check_out: "10:00",
      beds_type: "sofa",
    });
  });

  it("forgets an arrival of this day that the page does not have", () => {
    const today = { date: MON, time: "15:00" };
    sync(list(MON, row({ check_in: today, same_day: true })));
    expect(isSameDayCheckIn(job(), MON)).toBe(true);
    sync(list(MON, pageOnly()));
    expect(job().krossbooking).toMatchObject({
      check_in_date: null,
      next_unknown: true,
      guests: null,
    });
    expect(isSameDayCheckIn(job(), MON)).toBe(false);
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
        suiteTwo({ beds_type: "2 sofa?" })
      )
    );
    const [one, two] = getAllJobs();
    expect(one).toMatchObject({ double_beds: 2, pillow_covers_double: 4 });
    expect(bedProblem(one)).toBe("too-few");
    expect(two.krossbooking?.beds_type).toBe("2 sofa?");
    expect(bedProblem(two)).toBe("not-set");
  });

  it("does not ask when nobody is coming or the number is unknown", () => {
    sync(list(MON, row({ guests: null }), suiteTwo({ guests: 0 })));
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
  const jobOf = (name: string) =>
    only(getAllJobs().filter((j) => j.place_name === name));
  const listedPlaces = (day: string) =>
    [...jobsOnDay(getAllJobs(), day).values()]
      .filter((j) => isFromKrossbooking(j.properties, j, day))
      .map((j) => j.place_name)
      .sort();

  it("gets the new job, and loses one that nobody was assigned to", () => {
    sync(list(MON, row()));
    expect(sync(list(MON, suiteTwo()))).toMatchObject({ added: 1, removed: 0 });
    expect(listedPlaces(MON)).toEqual(["Suite Two"]);
    // It comes back with the next list, as the same job.
    sync(list(MON, row(), suiteTwo()));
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
    applyCleaningLists("second", [list(TUE, suiteTwo())]);
    sync(list(MON, row()), list(TUE));
    expect(listedPlaces(MON)).toEqual(["Suite One"]);
    expect(listedPlaces(TUE)).toEqual(["Suite Two"]);
  });

  it("does not need the rows of the list that could not be read", () => {
    sync(list(MON, row()));
    sync({ ...list(MON, suiteTwo()), skipped: 1 });
    expect(listedPlaces(MON)).toEqual(["Suite Two"]);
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
    sync(list(TUE, suiteTwo()));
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

describe("jobs of version 1.0.3, in the lists of several days", () => {
  /** Listed on Monday and Tuesday. */
  const older = (extra = {}) => {
    sync(list(MON, row()));
    const [saved] = readStoreSnapshot().jobs;
    const krossbooking = { ...saved.krossbooking!, listed_on: [MON, TUE] };
    replaceStoreData({
      ...readStoreSnapshot(),
      jobs: [{ ...saved, id: "j_older", krossbooking, ...extra }],
    });
  };

  it("show on both days until they are cleaned", () => {
    older();
    expect(shownOn(TUE)).toEqual(["j_older"]);
    const taps = new Set([`${place().id}|${MON}`]);
    assignAnna(MON, "j_older");
    expect(jobsOnDay(getAllJobs(), TUE, taps).size).toBe(0);
    expect(jobsOnDay(getAllJobs(), MON, taps).size).toBe(1);
  });

  it("keep the first day when the guests leave on both", () => {
    older();
    expect(sync(list(MON, row()), list(TUE, row())).added).toBe(1);
    expect(
      getAllJobs().map((j) => [j.date, j.krossbooking?.listed_on])
    ).toEqual([
      [MON, [MON]],
      [TUE, [TUE]],
    ]);
  });

  it("are about the only day that has a check-out", () => {
    older();
    sync(list(MON), list(TUE, row()));
    expect(job()).toMatchObject({
      id: "j_older",
      krossbooking: { listed_on: [TUE] },
    });
  });

  it("do not count for a later day when they are cleaned", () => {
    older({ status: "completed" });
    sync(list(TUE, row()));
    expect(getAllJobs().map((j) => [j.date, j.status])).toEqual([
      [MON, "completed"],
      [TUE, "pending"],
    ]);
  });

  it("for other guests of the same day leave that day", () => {
    sync(list(MON, row()));
    const [saved] = readStoreSnapshot().jobs;
    replaceStoreData({
      ...readStoreSnapshot(),
      jobs: [saved, { ...saved, id: "j_other" }],
    });
    sync(list(MON, row()));
    const listed = getAllJobs().filter((j) =>
      j.krossbooking?.listed_on?.includes(MON)
    );
    expect(only(listed).id).toBe(saved.id);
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

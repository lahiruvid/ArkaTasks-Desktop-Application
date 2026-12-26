// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CleaningList, CleaningRow } from "@/lib/desktop";
import { cleaningDay } from "@/lib/cleaning-day";
import {
  findDuplicatePlaces,
  mergeDuplicatePlaces,
} from "@/lib/duplicate-places";
import { cleanTapKey, type CleanTaps } from "@/lib/day-progress";
import {
  bedProblem,
  isAssigned,
  isFromKrossbooking,
  isSameDayCheckIn,
  jobsOnDay,
} from "@/lib/job-day";
import type { ListSource } from "@/lib/krossbooking-hotels";
import {
  applyCleaningLists,
  keepPlacesOfRemovedAccount,
  nameHotel,
} from "@/lib/krossbooking-places";
import { placeIdFor, roomKey } from "@/lib/krossbooking-rooms";
import { mergeAppData } from "@/lib/merge-data";
import { normalizeEmployee, normalizeProperty } from "@/lib/records";
import {
  confirmRemovals,
  keepAsCleaned,
  removedCleanings,
} from "@/lib/removed-cleanings";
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
  readStoreSnapshot,
  saveAppData,
  saveDayDetails,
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
const EMPTY = {
  properties: [],
  employees: [anna],
  jobs: [],
  owners: [],
  default_schedule: {},
  settings: {},
} as unknown as AppData;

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
  warnings: [],
});
const source = (accountId: string, hotelId: string): ListSource => ({
  accountId,
  hotelId,
  name: `Name of ${hotelId}`,
  isWholeHotel: true,
});
const CENTRE = source("first", "demo-centre");
/** Another hotel, with an account of its own on this computer */
const STATION = source("second", "demo-station");
/** `taps`: the places that the cleaners have marked as cleaned */
const apply = (
  from: ListSource,
  lists: CleaningList[],
  taps: CleanTaps | null = new Set()
) => applyCleaningLists(from, lists, taps);
const sync = (...lists: CleaningList[]) => apply(CENTRE, lists);
/** What one computer has when it knows nothing about the other one yet */
const onNewDevice = (...work: (() => void)[]): AppData => {
  replaceStoreData(EMPTY);
  work.forEach((step) => step());
  return readStoreSnapshot();
};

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
const setBeds = (single_beds: number, double_beds: number) =>
  saveDayDetails({
    date: MON,
    property: place(),
    changes: { single_beds, double_beds },
  });

beforeEach(() => {
  localStorage.clear();
  replaceStoreData(EMPTY);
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
      id: placeIdFor(roomKey("demo-centre", "13")),
      name: "Suite One",
      address: "Via Esempio 1",
      owner: "",
      owner_amount: 0,
      single_beds: 0,
      external_source: "krossbooking",
      external_key: KEY,
      external_account: "first",
      external_hotel: "demo-centre",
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

  it("another number or hotel with the same name is another room", () => {
    sync(list(MON, pageOnly()));
    expect(sync(list(MON, pageOnly({ room_id: "99" }))).newPlaces).toBe(1);
    const second = [list(MON, pageOnly({ room_id: "7" }))];
    expect(apply(STATION, second).newPlaces).toBe(1);
    expect(apply(STATION, second).newPlaces).toBe(0);
    expect(
      getAllProperties().map((p) => [p.external_hotel, p.external_room_id])
    ).toEqual([
      ["demo-centre", "13"],
      ["demo-centre", "99"],
      ["demo-station", "7"],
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

  it("does not archive or change a place that is missing from the list", () => {
    const today = cleaningDay();
    sync(list(today, row(), suiteTwo()));
    const before = JSON.stringify(getAllProperties());
    sync(list(today, row()));
    sync(list(today));
    expect(JSON.stringify(getAllProperties())).toBe(before);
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
    const { properties, jobs } = readStoreSnapshot();
    apply(STATION, [
      list(MON, row({ id: "9", room_id: "7", next_known: true })),
    ]);
    expect(readStoreSnapshot()).toMatchObject({ properties, jobs });
    expect(place().external_hotel).toBe("demo-centre");
    expect(job().krossbooking?.hotel_id).toBe("demo-centre");
  });

  it("the same room number in two accounts is two places", () => {
    sync(list(MON, row()));
    apply(STATION, [
      list(MON, row({ name: "Loft", address: "Via Esempio 7" })),
    ]);
    expect(getAllProperties().map((p) => p.name)).toEqual([
      "Loft",
      "Suite One",
    ]);
  });

  it("removing an account keeps its places and jobs, as the owner's own", () => {
    sync(list(MON, row()));
    apply(STATION, [list(MON, suiteTwo())]);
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

describe("two computers that sync the same hotel", () => {
  const OTHER = source("b1f0-other", "demo-centre");
  const MINE = source("a7c2-mine", "demo-centre");
  const mineSyncs = (...rows: CleaningRow[]) =>
    apply(MINE, [list(MON, ...rows)]);
  const otherSyncs = (...rows: CleaningRow[]) =>
    apply(OTHER, [list(MON, ...rows)]);
  /** As version 1.0.5 saved it: only with the account of the computer. */
  const asBefore = (data: AppData): AppData => ({
    ...data,
    krossbooking_hotels: undefined,
    properties: data.properties.map((p) => {
      const { external_hotel: _hotel, ...older } = p;
      return older;
    }),
    jobs: data.jobs.map((j) => {
      const { hotel_id: _hotel, ...older } = j.krossbooking!;
      return { ...j, krossbooking: older };
    }),
  });

  it("make one place and one job of a room that only the page has", () => {
    mineSyncs(pageOnly());
    expect(otherSyncs(pageOnly())).toMatchObject({ newPlaces: 0, added: 0 });
    expect(mineSyncs(pageOnly())).toMatchObject({ newPlaces: 0, added: 0 });
    expect(place().external_hotel).toBe("demo-centre");
    expect(job().krossbooking?.hotel_id).toBe("demo-centre");
  });

  it("make one place when both find it before they know about each other", () => {
    const mine = onNewDevice(() => mineSyncs(pageOnly()));
    const other = onNewDevice(() => otherSyncs(row()));
    const merged = mergeAppData(mine, other);
    expect(only(merged.properties).external_room_id).toBe("13");
    expect(merged.jobs).toHaveLength(1);
  });

  it("make no double of a place from before version 1.0.6", () => {
    const [listed, notListed] = [pageOnly(), pageOnly({ room_id: "14" })];
    mineSyncs(listed, { ...notListed, name: "Suite Two" });
    replaceStoreData(asBefore(readStoreSnapshot()));
    // This computer adds the hotel to all of its places, also to those not in the list.
    mineSyncs(listed);
    expect(getAllProperties().map((p) => p.external_hotel)).toEqual([
      "demo-centre",
      "demo-centre",
    ]);
    expect(otherSyncs({ ...notListed, name: "Suite Two" }).newPlaces).toBe(0);
  });

  it("make no new double after the owner merged the old one", () => {
    const mine = onNewDevice(() => mineSyncs(pageOnly()));
    const other = onNewDevice(() => otherSyncs(pageOnly()));
    // Version 1.0.5 gave them two ids.
    const doubles = asBefore({
      ...mine,
      properties: [
        ...mine.properties,
        ...other.properties.map((p) => ({ ...p, id: "kb_double" })),
      ],
    });
    replaceStoreData(doubles);
    const groups = findDuplicatePlaces(readStoreSnapshot());
    expect(groups).toHaveLength(1);
    mergeDuplicatePlaces(groups, MON);
    for (const syncs of [mineSyncs, otherSyncs, mineSyncs])
      expect(syncs(pageOnly()).newPlaces).toBe(0);
    const kept = only(getAllProperties().filter((p) => !p.merged_into));
    expect(kept).toMatchObject({
      external_hotel: "demo-centre",
      external_room_id: "13",
    });
  });

  it("a cleaning that Krossbooking cancelled goes away with either of them", () => {
    mineSyncs(row(), suiteTwo());
    otherSyncs(suiteTwo());
    expect(getAllJobs().map((j) => j.krossbooking?.listed_on)).toEqual([
      [],
      [MON],
    ]);
  });

  it("give the label back to a place that version 1.0.5 took it from", () => {
    mineSyncs(row(), suiteTwo());
    const [one, two] = getAllProperties();
    const kept = { ...one, id: "p_1", external_source: undefined };
    const byHand = normalizeProperty({ id: "p_2", name: "Loft" });
    const merged = { ...one, archived: true, merged_into: "p_1" };
    replaceStoreData({
      ...readStoreSnapshot(),
      properties: [kept, merged, two, byHand],
    });
    mineSyncs(suiteTwo());
    const sources = getAllProperties()
      .filter((p) => !p.merged_into)
      .map((p) => [p.name, p.external_source]);
    expect(sources).toEqual([
      ["Loft", undefined],
      ["Suite One", "krossbooking"],
      ["Suite Two", "krossbooking"],
    ]);
    // It stays with him after he removes the account.
    keepPlacesOfRemovedAccount(MINE.accountId);
    apply(STATION, [list(MON)]);
    expect(getAllProperties().map((p) => p.external_source)).toEqual(
      Array(4).fill(undefined)
    );
  });

  it("the first name of the hotel stays until the owner changes it", () => {
    mineSyncs(row());
    apply({ ...OTHER, name: "Account 1" }, [list(MON, row())]);
    const nameOf = () =>
      readStoreSnapshot().krossbooking_hotels?.["demo-centre"].name;
    expect(nameOf()).toBe("Name of demo-centre");
    nameHotel("demo-centre", "City centre");
    expect(nameOf()).toBe("City centre");
  });
});

describe("two hotels whose accounts have the same id", () => {
  // Every computer that had version 1.0.1 has an account "first".
  const THEIRS = source("first", "demo-station");
  const loft = row({ name: "Loft", address: "Via Altra 9" });

  it("keep their rooms apart, also with the same number", () => {
    sync(list(MON, row()));
    expect(apply(THEIRS, [list(MON, loft)]).newPlaces).toBe(1);
    expect(getAllProperties().map((p) => [p.name, p.external_hotel])).toEqual([
      ["Loft", "demo-station"],
      ["Suite One", "demo-centre"],
    ]);
    for (const [name, hotel_id] of [
      ["Loft", "demo-station"],
      ["Suite One", "demo-centre"],
    ])
      expect(
        only(getAllJobs().filter((j) => j.place_name === name)).krossbooking
      ).toMatchObject({ hotel_id });
  });

  it("and a place from before version 1.0.6 goes to the hotel it looks like", () => {
    sync(list(MON, row()));
    const { external_hotel: _hotel, ...older } = place();
    replaceStoreData({ ...readStoreSnapshot(), properties: [older] });
    expect(apply(THEIRS, [list(MON, loft)]).newPlaces).toBe(1);
    expect(sync(list(MON, row())).newPlaces).toBe(0);
    expect(getAllProperties().map((p) => [p.name, p.external_hotel])).toEqual([
      ["Loft", "demo-station"],
      ["Suite One", "demo-centre"],
    ]);
  });

  it("a place that was merged with version 1.0.5 is from Krossbooking again", () => {
    sync(list(MON, row()));
    const { external_hotel: _hotel, ...older } = place();
    const kept = { ...older, id: "p_1", external_source: undefined };
    const copy = { ...older, archived: true, merged_into: "p_1" };
    replaceStoreData({ ...readStoreSnapshot(), properties: [kept, copy] });
    expect(sync(list(MON, row())).newPlaces).toBe(0);
    expect(
      only(getAllProperties().filter((p) => !p.merged_into))
    ).toMatchObject({
      external_source: "krossbooking",
      external_hotel: "demo-centre",
    });
  });

  it("a renamed room at the same address is still the same place", () => {
    sync(list(MON, row()));
    const { external_hotel: _hotel, ...older } = place();
    replaceStoreData({ ...readStoreSnapshot(), properties: [older] });
    expect(sync(list(MON, row({ name: "Suite Uno" }))).newPlaces).toBe(0);
    expect(place()).toMatchObject({
      name: "Suite One",
      external_hotel: "demo-centre",
    });
  });

  it("make two places when each computer finds a room with the same name", () => {
    const room = pageOnly({ name: "Camera 1", room_id: "1" });
    const centre = onNewDevice(() => sync(list(MON, room)));
    const station = onNewDevice(() => apply(THEIRS, [list(MON, room)]));
    const merged = mergeAppData(centre, station);
    expect(merged.properties.map((p) => p.external_hotel).sort()).toEqual([
      "demo-centre",
      "demo-station",
    ]);
    expect(merged.jobs).toHaveLength(2);
  });
});

describe("two logins on one computer that open the same hotel", () => {
  it("do not remove each other's jobs, because each sees only its own rooms", () => {
    const one = { ...CENTRE, isWholeHotel: false };
    const two = { ...one, accountId: "a7c2-second" };
    apply(one, [list(MON, row())]);
    apply(two, [list(MON, suiteTwo())]);
    apply(one, [list(MON, row())]);
    expect(getAllJobs().map((j) => j.krossbooking?.listed_on)).toEqual([
      [MON],
      [MON],
    ]);
    apply(two, [list(MON)]);
    expect(getAllJobs().map((j) => j.krossbooking?.listed_on)).toEqual([
      [MON],
      [],
    ]);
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
      hotel_id: "demo-centre",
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

  it("a room that only the page has gets the time that guests leave, also later", () => {
    const onPage = (check_out: string) =>
      sync(list(MON, pageOnly({ check_out })));
    const checkOut = () => job().krossbooking?.check_out;
    onPage("");
    onPage("10:00");
    expect(checkOut()).toBe("10:00");
    onPage("10:30");
    expect(checkOut()).toBe("10:30");
    onPage("");
    expect(checkOut()).toBe("10:30");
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

  it("keeps the time and the guests of an arrival that the page has without them", () => {
    const arrival = (time: string | null) => ({ date: MON, time });
    const next = { same_day: true, next_known: true };
    sync(list(MON, row({ ...next, check_in: arrival("15:00") })));
    sync(list(MON, pageOnly({ ...next, check_in: arrival(null) })));
    const known = { check_in_time: "15:00", guests: 5 };
    expect(job().krossbooking).toMatchObject(known);
    sync(
      list(MON, pageOnly({ ...next, check_in: arrival("16:00"), guests: 2 }))
    );
    expect(job().krossbooking).toMatchObject({
      check_in_time: "16:00",
      guests: 2,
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
    setBeds(2, 2);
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

describe("a list that loses a cleaning", () => {
  const today = cleaningDay();
  const jobOf = (name: string) =>
    only(getAllJobs().filter((j) => j.place_name === name));
  const listedPlaces = (day: string) =>
    [...jobsOnDay(getAllJobs(), day).values()]
      .filter((j) => isFromKrossbooking(j.properties, j, day))
      .map((j) => j.place_name)
      .sort();
  const told = () =>
    removedCleanings(readStoreSnapshot()).map(({ place: name, cleaners }) => [
      name,
      ...cleaners.map((c) => c.name),
    ]);

  it("takes the job out of the plan, and tells the owner", () => {
    sync(list(MON, row()));
    expect(sync(list(MON, suiteTwo()))).toMatchObject({ added: 1, removed: 1 });
    expect(listedPlaces(MON)).toEqual(["Suite Two"]);
    expect(told()).toEqual([["Suite One"]]);
    // It comes back with the next list, as the same job.
    sync(list(MON, row(), suiteTwo()));
    expect(listedPlaces(MON)).toEqual(["Suite One", "Suite Two"]);
    expect(getAllJobs()).toHaveLength(2);
    expect(told()).toEqual([]);
  });

  it("says nothing about a place that the owner has deleted for good", () => {
    sync(list(MON, row()));
    sync(list(MON));
    expect(told()).toEqual([["Suite One"]]);
    forgetDeleted("places", place().id);
    expect(told()).toEqual([]);
  });

  it.each([
    ["today", today],
    ["on a coming day", MON],
  ])("also when a cleaner is assigned, %s", (_, day) => {
    sync(list(day, row()));
    assignAnna(day, job().id);
    expect(sync(list(day))).toMatchObject({ removed: 1 });
    expect(listedPlaces(day)).toEqual([]);
    expect(told()).toEqual([["Suite One", "Anna Example"]]);
    // As a day that the owner has cleared: not in the reports, and not on Anna's phone.
    expect(job().status).toBe("cancelled");
    const before = JSON.stringify(readStoreSnapshot());
    expect(sync(list(day))).toMatchObject({ removed: 0 });
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);

    // Nobody has told Anna anything yet.
    sync(list(day, row()));
    expect(told()).toEqual([]);
    expect(job()).toMatchObject({
      status: "pending",
      job_assignments: [{ employee_name: "Anna Example" }],
      krossbooking: { listed_on: [day] },
    });
  });

  it("a cleaning that comes back after the owner's OK has no cleaner", () => {
    sync(list(MON, row()));
    assignAnna(MON, job().id);
    sync(list(MON));
    confirmRemovals([job().id]);
    expect(told()).toEqual([]);
    sync(list(MON, row()));
    expect(isAssigned(job())).toBe(false);
    expect(listedPlaces(MON)).toEqual(["Suite One"]);
    // When it goes away again, there is nobody to tell.
    sync(list(MON));
    expect(told()).toEqual([["Suite One"]]);
  });

  it("a cleaning that is done stays, and so does its pay", () => {
    sync(list(today, row()));
    assignAnna(today, job().id);
    const tapped = new Set([cleanTapKey(place().id, today)]);
    for (const taps of [tapped, null]) {
      expect(apply(CENTRE, [list(today)], taps)).toMatchObject({ removed: 0 });
      expect(isAssigned(job())).toBe(true);
    }
    // The owner says it, because nobody has tapped.
    sync(list(today));
    keepAsCleaned(job().id);
    expect(told()).toEqual([]);
    sync(list(today));
    expect(job().status).toBe("completed");
    expect(isAssigned(job())).toBe(true);
    expect(listedPlaces(today)).toEqual(["Suite One"]);
  });

  it("nobody was planned when the owner had taken the cleaner away", () => {
    sync(list(MON, row()));
    assignAnna(MON, job().id);
    upsertJobForPlace({
      date: MON,
      property: place(),
      employeeIds: [],
      employees: [anna],
    });
    sync(list(MON));
    expect(told()).toEqual([["Suite One"]]);
  });

  it("wins over a tick of a computer that did not know it", () => {
    vi.useFakeTimers({ now: Date.now() });
    const later = () => vi.advanceTimersByTime(1000);
    sync(list(MON, row()));
    assignAnna(MON, job().id);
    const other = readStoreSnapshot();
    later();
    sync(list(MON));
    const known = readStoreSnapshot();
    // Both have the same cleaning. Only one of them has seen the new list.
    for (const prefer of ["local", "cloud"] as const) {
      replaceStoreData(mergeAppData(other, known, prefer));
      expect(told()).toEqual([["Suite One", "Anna Example"]]);
      expect(isAssigned(job())).toBe(false);
    }
    // A tick after that: the next sync takes it out again.
    replaceStoreData(other);
    later();
    assignAnna(MON, job().id);
    replaceStoreData(mergeAppData(readStoreSnapshot(), known, "local"));
    expect(isAssigned(job())).toBe(true);
    later();
    sync(list(MON));
    expect(isAssigned(job())).toBe(false);
    expect(told()).toEqual([["Suite One", "Anna Example"]]);
    vi.useRealTimers();
  });

  it("takes out what version 1.0.6 had kept in the plan", () => {
    sync(list(MON, row()));
    assignAnna(MON, job().id);
    const { krossbooking, ...kept } = job();
    if (!krossbooking) throw new Error("no details");
    saveAppData({
      jobs: [
        {
          ...kept,
          krossbooking: { ...krossbooking, listed_on: [], removed_from: [MON] },
        },
      ],
    });
    expect(sync(list(MON))).toMatchObject({ removed: 1 });
    expect(told()).toEqual([["Suite One", "Anna Example"]]);
  });

  it("a place that the owner plans himself can be planned again", () => {
    addProperty(
      normalizeProperty({ name: "Suite One", address: "Via Esempio 1" })
    );
    sync(list(MON, row()));
    assignAnna(MON, job().id);
    sync(list(MON));
    expect(isAssigned(job())).toBe(false);
    assignAnna(MON);
    sync(list(MON));
    expect(isAssigned(job())).toBe(true);
  });

  it("leaves the other day and the other hotel alone", () => {
    sync(list(MON, row()), list(TUE, row()));
    apply(STATION, [list(TUE, suiteTwo())]);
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
    expect(place().id).toBe(`${placeIdFor(roomKey("demo-centre", "13"))}_2`);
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

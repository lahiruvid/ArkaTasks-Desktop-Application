// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CleaningList, CleaningRow } from "@/lib/desktop";
import {
  applyCleaningList,
  checkInText,
  otherDetailsText,
  placeIdFor,
} from "@/lib/krossbooking-places";
import { mergeAppData } from "@/lib/merge-data";
import {
  addProperty,
  applyCloudData,
  archiveProperty,
  getAllEmployees,
  getAllJobs,
  getAllProperties,
  leanAppData,
  normalizeEmployee,
  normalizeProperty,
  readStoreSnapshot,
  updateJobStatus,
  updateProperty,
  upsertJobForPlace,
} from "@/lib/store";
import type { AppData } from "@/types/database";

const anna = normalizeEmployee({ id: "e_anna", name: "Anna Example" });

/** Replaces everything on this "device". */
const replaceStoreData = (data: AppData) =>
  expect(
    applyCloudData(data, 1, { allowEmptyOverwrite: true, allowShrink: true })
  ).toBe(true);

const row = (extra: Partial<CleaningRow> = {}): CleaningRow => ({
  id: "101",
  name: "Suite One",
  address: "Via Esempio 1",
  check_out: "",
  check_in: { date: "2099-06-10", time: "17:00" },
  guests: 5,
  beds_type: "",
  notes: "",
  ...extra,
});

const list = (...rows: CleaningRow[]): CleaningList => ({
  hotel_id: "demo-hotel",
  rows,
  skipped: 0,
});

const only = <T>(items: T[]): T => {
  expect(items).toHaveLength(1);
  return items[0];
};
const place = () => only(getAllProperties());
const job = () => only(getAllJobs());
const assignAnna = (date = "2099-06-10") =>
  upsertJobForPlace({
    date,
    property: place(),
    employeeIds: [anna.id],
    employees: [anna],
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
    expect(applyCleaningList(list(row()))).toEqual({
      places: 1,
      newPlaces: 1,
      changedPlaces: 0,
      newJobs: 1,
      changedJobs: 0,
    });
    expect(place()).toMatchObject({
      id: placeIdFor("kb:demo-hotel:101"),
      name: "Suite One",
      address: "Via Esempio 1",
      owner: "",
      owner_amount: 0,
      single_beds: 0,
      external_source: "krossbooking",
      external_key: "kb:demo-hotel:101",
    });
  });

  it("updates name and address of an existing place and keeps the rest", () => {
    applyCleaningList(list(row()));
    updateProperty(place().id, {
      ...place(),
      owner: "Owner One",
      owner_amount: 70,
      double_beds: 2,
    });
    const result = applyCleaningList(
      list(row({ name: "Suite Uno", address: "Via Esempio 2" }))
    );
    expect(result).toMatchObject({ newPlaces: 0, changedPlaces: 1 });
    expect(place()).toMatchObject({
      name: "Suite Uno",
      address: "Via Esempio 2",
      owner: "Owner One",
      owner_amount: 70,
      double_beds: 2,
    });
    expect(job().place_name).toBe("Suite Uno");
  });

  it("an empty address does not remove the one we have", () => {
    applyCleaningList(list(row()));
    applyCleaningList(list(row({ address: "" })));
    expect(place().address).toBe("Via Esempio 1");
  });

  it("does not archive or change a place that is missing from a list", () => {
    applyCleaningList(list(row(), row({ id: "102", name: "Suite Two" })));
    const before = JSON.stringify(getAllProperties());
    applyCleaningList(list(row()));
    applyCleaningList(list());
    expect(JSON.stringify(getAllProperties())).toBe(before);
    expect(getAllJobs()).toHaveLength(2);
  });

  it("leaves places added by hand alone, also with the same name", () => {
    addProperty(
      normalizeProperty({ id: "p_1", name: "Suite One", single_beds: 4 })
    );
    const before = JSON.stringify(place());
    applyCleaningList(list(row()));
    const manual = getAllProperties().find((p) => p.id === "p_1");
    expect(getAllProperties()).toHaveLength(2);
    expect(JSON.stringify(manual)).toBe(before);
  });

  it("a place the owner archived stays archived and gets no new job", () => {
    applyCleaningList(list(row({ check_in: null })));
    archiveProperty(place().id);
    applyCleaningList(list(row({ name: "Suite Uno" })));
    expect(place()).toMatchObject({ archived: true, name: "Suite Uno" });
    expect(getAllJobs()).toHaveLength(0);
  });

  it("the same id in another hotel is another place", () => {
    applyCleaningList(list(row()));
    applyCleaningList({ ...list(row()), hotel_id: "other-hotel" });
    expect(getAllProperties()).toHaveLength(2);
  });

  it("the edit form, which sends no link and no address, keeps both", () => {
    applyCleaningList(list(row()));
    const form = { ...place(), owner: "Owner One" };
    delete form.external_source;
    delete form.external_key;
    delete form.address;
    updateProperty(form.id, form);
    expect(place()).toMatchObject({
      owner: "Owner One",
      external_key: "kb:demo-hotel:101",
      address: "Via Esempio 1",
    });
  });
});

describe("jobs", () => {
  it("makes one job on the check-in date, without cleaner and not cleaned", () => {
    applyCleaningList(
      list(row({ check_out: "10:00", beds_type: "2 double", notes: "Cot" }))
    );
    expect(job()).toMatchObject({
      property_id: place().id,
      date: "2099-06-10",
      status: "pending",
      job_assignments: [],
      notes: null,
      krossbooking: {
        check_in_time: "17:00",
        check_out: "10:00",
        guests: 5,
        beds_type: "2 double",
        notes: "Cot",
      },
    });
    expect(getAllEmployees()).toHaveLength(1);
  });

  it("the same list again makes no doubles and changes nothing", () => {
    const both = list(row(), row({ id: "102", name: "Suite Two" }), row());
    applyCleaningList(both);
    const before = JSON.stringify(readStoreSnapshot());
    expect(applyCleaningList(both)).toEqual({
      places: 2,
      newPlaces: 0,
      changedPlaces: 0,
      newJobs: 0,
      changedJobs: 0,
    });
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
  });

  it("another check-in date is another job", () => {
    applyCleaningList(list(row()));
    applyCleaningList(
      list(row({ check_in: { date: "2099-06-14", time: null } }))
    );
    expect(getAllJobs().map((j) => j.date)).toEqual([
      "2099-06-10",
      "2099-06-14",
    ]);
  });

  it("a row without a check-in only gives the place", () => {
    expect(applyCleaningList(list(row({ check_in: null }))).newJobs).toBe(0);
    expect(place().name).toBe("Suite One");
  });

  it("new details keep cleaner, tick, price and the owner's note", () => {
    applyCleaningList(list(row()));
    assignAnna();
    updateJobStatus(job().id, "completed");
    const before = job();
    expect(applyCleaningList(list(row({ guests: 3 }))).changedJobs).toBe(1);
    expect(job().krossbooking?.guests).toBe(3);
    expect({ ...job(), krossbooking: null }).toEqual({
      ...before,
      krossbooking: null,
    });
  });

  it("uses a job the owner already made for that place and day", () => {
    applyCleaningList(list(row({ check_in: null })));
    assignAnna();
    expect(applyCleaningList(list(row()))).toMatchObject({
      newJobs: 0,
      changedJobs: 1,
    });
    expect(job().job_assignments).toHaveLength(1);
  });

  it("assigning and clearing cleaners keeps the check-in details", () => {
    applyCleaningList(list(row()));
    assignAnna();
    expect(job().krossbooking?.guests).toBe(5);
    upsertJobForPlace({
      date: "2099-06-10",
      property: place(),
      employeeIds: [],
      employees: [],
    });
    expect(job()).toMatchObject({
      status: "cancelled",
      krossbooking: { guests: 5 },
    });
    // A cleared day is the owner's decision: a sync does not bring it back.
    applyCleaningList(list(row({ guests: 2 })));
    expect(job()).toMatchObject({
      status: "cancelled",
      krossbooking: { guests: 2 },
    });
  });

  it("beds and prices filled in later reach the job that waits", () => {
    applyCleaningList(list(row()));
    updateProperty(place().id, {
      ...place(),
      single_beds: 1,
      double_beds: 2,
      owner_amount: 70,
      employee_pay_amount: 30,
    });
    assignAnna();
    expect(job()).toMatchObject({
      single_beds: 1,
      double_beds: 2,
      charged_amount: 70,
      employee_pay_amount: 30,
    });
  });
});

describe("two devices", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a sync never removes a cleaner assigned on the other device", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    applyCleaningList(list(row()));
    const start = readStoreSnapshot();
    assignAnna();
    const phone = readStoreSnapshot();

    // The laptop syncs an hour later and has not seen the new cleaner.
    vi.setSystemTime(Date.now() + 3_600_000);
    replaceStoreData(start);
    applyCleaningList(list(row({ guests: 2 })));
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
    applyCleaningList(list(row()));
    updateProperty(place().id, { ...place(), owner_amount: 70 });
    const first = readStoreSnapshot();

    replaceStoreData({ ...first, properties: [], jobs: [] });
    applyCleaningList(list(row()));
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
    applyCleaningList(list(row()));
    const uploaded = JSON.parse(
      JSON.stringify(leanAppData(readStoreSnapshot()))
    ) as AppData;
    replaceStoreData(uploaded);
    expect(place()).toMatchObject({
      external_key: "kb:demo-hotel:101",
      address: "Via Esempio 1",
    });
    expect(job().krossbooking?.check_in_time).toBe("17:00");
  });
});

describe("texts and ids", () => {
  it("describes a check-in", () => {
    const details = {
      check_in_time: "17:00",
      check_out: "10:00",
      guests: 1,
      beds_type: "1 double",
      notes: "<b>Late</b>",
      changed_at: "",
    };
    expect(checkInText(details)).toBe("Check-in 17:00 · 1 guest");
    expect(otherDetailsText(details)).toBe(
      "Check-out 10:00 · Beds: 1 double · <b>Late</b>"
    );
    expect(checkInText({ ...details, check_in_time: null, guests: null })).toBe(
      "Check-in, no time"
    );
  });

  it("gives every source key its own stable id", () => {
    const ids = new Set(
      Array.from({ length: 5000 }, (_, i) => placeIdFor(`kb:demo-hotel:${i}`))
    );
    expect(ids.size).toBe(5000);
  });
});

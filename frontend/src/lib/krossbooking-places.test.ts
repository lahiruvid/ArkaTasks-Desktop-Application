// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  applyKrossbookingPlaces,
  placeIdFor,
  sizeFromHint,
  type KbPlaceRow,
} from "@/lib/krossbooking-places";
import { mergeAppData } from "@/lib/merge-data";
import {
  addProperty,
  applyCloudData,
  archiveProperty,
  getAllJobs,
  getAllProperties,
  getOwners,
  leanAppData,
  normalizeProperty,
  readStoreSnapshot,
  unarchiveProperty,
  updateProperty,
} from "@/lib/store";
import type { AppData } from "@/types/database";

const TODAY = "2026-06-10";

/** Replaces everything on this "device". */
const replaceStoreData = (data: AppData) =>
  expect(
    applyCloudData(data, 1, { allowEmptyOverwrite: true, allowShrink: true })
  ).toBe(true);

const row = (extra: Partial<KbPlaceRow> = {}): KbPlaceRow => ({
  source_key: "kb:demo-hotel:101",
  name: "Suite One",
  single_beds: 1,
  double_beds: 1,
  size_hint: null,
  removed: false,
  ...extra,
});

const only = () => {
  const places = getAllProperties();
  expect(places).toHaveLength(1);
  return places[0];
};

const jobOn = (date: string, propertyId: string) =>
  ({
    id: `j-${date}`,
    property_id: propertyId,
    date,
    status: "pending",
    place_name: "Suite One",
    job_assignments: [],
  }) as unknown as AppData["jobs"][number];

beforeEach(() => {
  localStorage.clear();
  replaceStoreData({
    properties: [],
    employees: [],
    jobs: [],
    owners: [],
    default_schedule: {},
    settings: {},
  } as unknown as AppData);
});

describe("applyKrossbookingPlaces", () => {
  it("adds a new place with the owner's fields left empty", () => {
    const result = applyKrossbookingPlaces([row()], TODAY);
    expect(result.added).toBe(1);
    expect(only()).toMatchObject({
      id: placeIdFor("kb:demo-hotel:101"),
      name: "Suite One",
      single_beds: 1,
      double_beds: 1,
      beds: 2,
      size: "",
      owner: "",
      owner_amount: 0,
      external_source: "krossbooking",
      external_key: "kb:demo-hotel:101",
    });
    expect(getOwners()).toHaveLength(0);
  });

  it("changes nothing the second time", () => {
    applyKrossbookingPlaces([row()], TODAY);
    const before = JSON.stringify(readStoreSnapshot());
    const result = applyKrossbookingPlaces([row()], TODAY);
    expect(result).toEqual({
      added: 0,
      renamed: 0,
      bedsChanged: 0,
      archived: 0,
      kept: 0,
    });
    expect(JSON.stringify(readStoreSnapshot())).toBe(before);
  });

  it("takes over a new name and beds, and keeps prices and owner", () => {
    applyKrossbookingPlaces([row()], TODAY);
    updateProperty(only().id, {
      ...only(),
      owner: "Owner One",
      owner_amount: 70,
      pillow_covers_double: 4,
    });
    const result = applyKrossbookingPlaces(
      [row({ name: "Suite Uno", double_beds: 2 })],
      TODAY
    );
    expect(result).toMatchObject({ renamed: 1, bedsChanged: 1 });
    expect(only()).toMatchObject({
      name: "Suite Uno",
      double_beds: 2,
      beds: 3,
      owner: "Owner One",
      owner_amount: 70,
      pillow_covers_double: 4,
    });
  });

  it("a rename leaves past jobs, and so old reports, with the old name", () => {
    applyKrossbookingPlaces([row()], TODAY);
    const id = only().id;
    replaceStoreData({
      ...readStoreSnapshot(),
      jobs: [jobOn("2020-01-01", id), jobOn("2099-01-01", id)],
    });
    applyKrossbookingPlaces([row({ name: "Suite Uno" })], TODAY);
    const names = getAllJobs().map((j) => [j.date, j.place_name]);
    expect(names).toEqual([
      ["2020-01-01", "Suite One"],
      ["2099-01-01", "Suite Uno"],
    ]);
  });

  it("archives a removed place, once", () => {
    applyKrossbookingPlaces([row()], TODAY);
    const gone = [row({ removed: true })];
    expect(applyKrossbookingPlaces(gone, TODAY).archived).toBe(1);
    expect(only()).toMatchObject({ archived: true, external_removed: true });

    unarchiveProperty(only().id);
    expect(applyKrossbookingPlaces(gone, TODAY).archived).toBe(0);
    expect(only().archived).toBe(false);
  });

  it("only flags a removed place that has a job today or later", () => {
    applyKrossbookingPlaces([row()], TODAY);
    replaceStoreData({
      ...readStoreSnapshot(),
      jobs: [jobOn(TODAY, only().id)],
    });
    const result = applyKrossbookingPlaces([row({ removed: true })], TODAY);
    expect(result).toMatchObject({ archived: 0, kept: 1 });
    expect(only()).toMatchObject({ archived: false, external_removed: true });
  });

  it("archives a removed place whose jobs are all in the past, and keeps them", () => {
    applyKrossbookingPlaces([row()], TODAY);
    replaceStoreData({
      ...readStoreSnapshot(),
      jobs: [jobOn("2026-06-09", only().id)],
    });
    applyKrossbookingPlaces([row({ name: "Other", removed: true })], TODAY);
    expect(only()).toMatchObject({ archived: true, name: "Suite One" });
    expect(getAllJobs()).toHaveLength(1);
    expect(getAllJobs()[0].place_name).toBe("Suite One");
  });

  it("clears the flag when a place comes back, without restoring it", () => {
    applyKrossbookingPlaces([row()], TODAY);
    applyKrossbookingPlaces([row({ removed: true })], TODAY);
    applyKrossbookingPlaces([row()], TODAY);
    expect(only()).toMatchObject({ archived: true, external_removed: false });
  });

  it("does not add a place that is already removed", () => {
    applyKrossbookingPlaces([row({ removed: true })], TODAY);
    expect(getAllProperties()).toHaveLength(0);
  });

  it("leaves places added by hand alone, also with the same name", () => {
    addProperty(
      normalizeProperty({
        id: "p_1",
        name: "Suite One",
        single_beds: 4,
        double_beds: 0,
        created_at: "2026-01-01T00:00:00.000Z",
      })
    );
    const before = JSON.stringify(getAllProperties()[0]);
    applyKrossbookingPlaces([row()], TODAY);
    applyKrossbookingPlaces([row({ removed: true })], TODAY);
    const manual = getAllProperties().find((p) => p.id === "p_1");
    expect(JSON.stringify(manual)).toBe(before);
    expect(manual).not.toHaveProperty("external_source");
  });
});

describe("two devices", () => {
  it("make one place, and the copy with the owner's prices wins", () => {
    applyKrossbookingPlaces([row()], TODAY);
    updateProperty(only().id, { ...only(), owner_amount: 70 });
    const first = readStoreSnapshot();

    replaceStoreData({ ...first, properties: [] });
    applyKrossbookingPlaces([row()], TODAY);
    const second = readStoreSnapshot();

    for (const merged of [
      mergeAppData(first, second),
      mergeAppData(second, first),
    ]) {
      expect(merged.properties).toHaveLength(1);
      expect(merged.properties[0]).toMatchObject({
        owner_amount: 70,
        external_key: "kb:demo-hotel:101",
      });
    }
  });

  it("finds the place again after an old app version dropped the link", () => {
    applyKrossbookingPlaces([row()], TODAY);
    const old = { ...only() };
    delete old.external_source;
    delete old.external_key;
    replaceStoreData({ ...readStoreSnapshot(), properties: [old] });
    expect(only()).not.toHaveProperty("external_key");
    applyKrossbookingPlaces([row()], TODAY);
    expect(only().external_key).toBe("kb:demo-hotel:101");
  });
});

describe("the link survives", () => {
  it("the edit form, which does not send it", () => {
    applyKrossbookingPlaces([row()], TODAY);
    const form = { ...only(), owner: "Owner One" };
    delete form.external_source;
    delete form.external_key;
    updateProperty(form.id, form);
    expect(only()).toMatchObject({
      owner: "Owner One",
      external_source: "krossbooking",
      external_key: "kb:demo-hotel:101",
    });
  });

  it("archiving, backups and the upload to the cloud", () => {
    applyKrossbookingPlaces([row()], TODAY);
    archiveProperty(only().id);
    const uploaded = leanAppData(readStoreSnapshot());
    expect(uploaded.properties[0]).toMatchObject({
      external_source: "krossbooking",
      external_key: "kb:demo-hotel:101",
      archived: true,
    });
  });
});

describe("ids and sizes", () => {
  it("gives every source key its own stable id", () => {
    const ids = new Set(
      Array.from({ length: 5000 }, (_, i) => placeIdFor(`kb:demo-hotel:${i}`))
    );
    expect(ids.size).toBe(5000);
    expect(placeIdFor("kb:demo-hotel:101")).toBe(
      placeIdFor("kb:demo-hotel:101")
    );
  });

  it("maps only clear sizes", () => {
    expect(sizeFromHint(" Bilocale ")).toBe("Bilocale");
    expect(sizeFromHint("studio")).toBe("Monolocale");
    expect(sizeFromHint("Camera doppia")).toBe("");
    expect(sizeFromHint(null)).toBe("");
  });
});

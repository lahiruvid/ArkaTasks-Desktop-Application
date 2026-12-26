import { beforeEach, describe, expect, it } from "vitest";
import { blockedText } from "@/lib/delete-permanently";
import { mergeDeleted } from "@/lib/deleted-items";
import { mergeAppData } from "@/lib/merge-data";
import {
  normalizeEmployee,
  normalizeJob,
  normalizeProperty,
  normalizeSettings,
} from "@/lib/records";
import {
  applyCloudData,
  forgetDeleted,
  invalidateStoreCache,
  leanAppData,
  readStoreSnapshot,
  restoreAppData,
} from "@/lib/store";
import type { AppData } from "@/types/database";

const data = (extra: Partial<AppData> = {}): AppData => ({
  properties: [
    normalizeProperty({ id: "p_keep", name: "Keep" }),
    normalizeProperty({ id: "p_gone", name: "Gone" }),
  ],
  employees: [
    normalizeEmployee({ id: "e_keep", name: "Anna Example" }),
    normalizeEmployee({ id: "e_gone", name: "Gone Example" }),
  ],
  jobs: [normalizeJob({ id: "j1", property_id: "p_keep", date: "2026-01-02" })],
  owners: [],
  default_schedule: { p_keep: ["e_keep"], p_gone: [] },
  settings: normalizeSettings(undefined),
  ...extra,
});
const DELETED = { places: ["p_gone"], employees: ["e_gone"] };
const idsOf = (d: AppData) => [
  d.properties.map((p) => p.id),
  d.employees.map((e) => e.id),
  Object.keys(d.default_schedule),
  d.jobs.map((j) => j.id),
];
const LEFT = [["p_keep"], ["e_keep"], ["p_keep"], ["j1"]];

beforeEach(() => {
  localStorage.clear();
  invalidateStoreCache();
});

describe("deleted places and employees", () => {
  it("do not come back from a device that was offline", () => {
    const cloud = mergeAppData(data(), data({ deleted: DELETED }));
    expect(idsOf(cloud)).toEqual(LEFT);
    expect(cloud.deleted).toEqual(DELETED);
    expect(idsOf(mergeAppData(cloud, data(), "cloud"))).toEqual(LEFT);
  });

  it("leave the other devices, although that makes their data smaller", () => {
    restoreAppData(data());
    const merged = mergeAppData(data(), data({ deleted: DELETED }));
    expect(applyCloudData(merged, Date.now())).toBe(true);
    expect(idsOf(readStoreSnapshot())).toEqual(LEFT);
    // Anything else that is missing is still refused.
    expect(applyCloudData({ ...merged, properties: [] }, Date.now())).toBe(
      false
    );
  });

  it("do not come back from an old backup", () => {
    restoreAppData(data());
    forgetDeleted("places", "p_gone");
    forgetDeleted("employees", "e_gone");
    expect(readStoreSnapshot().deleted).toEqual(DELETED);
    restoreAppData(data(), "test", { allowShrink: true });
    expect(idsOf(readStoreSnapshot())).toEqual(LEFT);
  });

  it("are not in the data when nothing was deleted", () => {
    expect("deleted" in leanAppData(data())).toBe(false);
    expect(mergeDeleted({ places: "x" }, null)).toBeUndefined();
  });
});

describe("why something cannot be deleted", () => {
  it("counts past and planned jobs", () => {
    expect(blockedText("place", { past: 12, planned: 0 })).toBe(
      "This place has 12 past jobs, so it can't be deleted. It stays archived and its history is kept."
    );
    expect(blockedText("employee", { past: 1, planned: 2 })).toContain(
      "This employee has 1 past job and 2 planned jobs,"
    );
  });
});

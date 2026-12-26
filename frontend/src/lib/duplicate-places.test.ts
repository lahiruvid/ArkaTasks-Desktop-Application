// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  findDuplicatePlaces,
  mergeDuplicatePlaces,
} from "@/lib/duplicate-places";
import {
  normalizeEmployee,
  normalizeJob,
  normalizeProperty,
} from "@/lib/records";
import { applyCloudData, readStoreSnapshot } from "@/lib/store";
import type { AppData, Job, Property } from "@/types/database";

const TODAY = "2099-06-08";
const place = (id: string, extra: Partial<Property> = {}) =>
  normalizeProperty({
    id,
    name: "Suite One",
    address: "Via Esempio 1",
    external_source: "krossbooking",
    external_key: `kb:demo-hotel:${id}`,
    ...extra,
  });
/** More than the copies have, so this place is the one to keep. */
const SETTINGS = {
  owner: "O",
  size: "Bilocale",
  employee_pay_amount: 30,
  pillow_cost: 2,
} as const;
const byHand = (id: string, extra: Partial<Property> = {}) =>
  normalizeProperty({ id, name: "Suite One", ...extra });
const job = (id: string, extra: Partial<Job> = {}) =>
  normalizeJob({ id, property_id: "a", date: TODAY, ...extra });
const cleaner = (id: string) => ({
  id: `a_${id}`,
  job_id: "",
  employee_id: id,
  employee_name: id,
});
const kb = (check_in_date: string, listed_on = [TODAY]) => ({
  check_in_date,
  listed_on,
  check_in_time: null,
  check_out: "",
  guests: 4,
  beds_type: "",
  notes: "",
  changed_at: `${TODAY}T08:00:00.000Z`,
});

const load = (
  properties: Property[],
  jobs: Job[] = [],
  default_schedule = {}
) =>
  applyCloudData(
    {
      properties,
      jobs,
      default_schedule,
      employees: ["anna", "luca"].map((id) => normalizeEmployee({ id })),
      owners: [],
      settings: {},
    } as unknown as AppData,
    1,
    { allowEmptyOverwrite: true, allowShrink: true }
  );
const groups = () => findDuplicatePlaces(readStoreSnapshot());
const mergeAll = () => mergeDuplicatePlaces(groups(), TODAY);
const find = <T extends { id: string }>(items: T[], id: string) =>
  items.find((item) => item.id === id);

beforeEach(() => localStorage.clear());

describe("findDuplicatePlaces", () => {
  it("finds the same room and address, and keeps the one with settings", () => {
    load([
      place("a"),
      place("b", { name: "suite  one", owner: "Owner One", owner_amount: 70 }),
      place("c", { name: "Suite Two" }),
    ]);
    expect(groups()).toMatchObject([
      { keep: { id: "b" }, others: [{ id: "a" }], isSure: true },
    ]);
  });

  it("asks about a place added by hand that has only the same name", () => {
    load([place("a"), byHand("p", { owner: "Owner One" })]);
    expect(groups()).toMatchObject([
      { keep: { id: "p" }, others: [{ id: "a" }], isSure: false },
    ]);
  });

  it("does not mix up two addresses, or two places added by hand", () => {
    load([
      place("a"),
      place("b", { address: "Via Altra 2" }),
      byHand("p"),
      byHand("q", { name: "Loft" }),
      byHand("r", { name: "Loft" }),
    ]);
    expect(groups()).toEqual([]);
  });
});

describe("rooms that only the cleaning page has, without an address", () => {
  const room = (
    id: string,
    external_hotel: string | undefined,
    external_room_id: string,
    name = "Camera 1"
  ) => place(id, { name, address: "", external_hotel, external_room_id });

  it("of two hotels are two rooms, whatever their name and number", () => {
    load([room("a", "demo-centre", "1"), room("b", "demo-station", "1")]);
    expect(groups()).toEqual([]);
    load([room("a", "demo-centre", "1"), room("b", "demo-centre", "2")]);
    expect(groups()).toEqual([]);
  });

  it("are surely one when hotel and number are the same, also with another name", () => {
    load([
      room("a", "demo-centre", "1"),
      room("b", "demo-centre", "1", "My room"),
    ]);
    expect(groups()).toMatchObject([{ isSure: true, others: [{}] }]);
  });

  it("are perhaps one when a copy does not know its hotel", () => {
    load([room("a", "demo-centre", "1"), room("b", undefined, "1")]);
    expect(groups()).toMatchObject([{ isSure: false }]);
    // It could belong to each of the two.
    load([
      room("a", "demo-centre", "1"),
      room("b", "demo-station", "1"),
      byHand("c", { name: "Camera 1" }),
    ]);
    expect(groups()).toEqual([]);
  });

  it("do not hide two copies that have an address", () => {
    load([
      room("a", "demo-centre", "1"),
      place("b", { external_hotel: "demo-station", external_room_id: "1" }),
      byHand("c", { address: "Via Esempio 1" }),
      room("d", "demo-centre", "2", "Suite One"),
    ]);
    const [{ keep, others, isSure }] = groups();
    expect([keep, ...others].map((p) => p.id).sort()).toEqual(["b", "c"]);
    expect(isSure).toBe(true);
  });
});

describe("mergeDuplicatePlaces", () => {
  it("moves the jobs, keeps the settings and archives the copy", () => {
    load(
      [
        place("a", { double_beds: 2 }),
        place("b", { owner_amount: 70, ...SETTINGS }),
      ],
      [
        job("j1", { date: "2099-06-01", job_assignments: [cleaner("anna")] }),
        job("j2", { krossbooking: kb("2099-06-10") }),
      ],
      { a: ["anna"] }
    );
    mergeAll();
    const data = readStoreSnapshot();
    expect(find(data.properties, "b")).toMatchObject({
      double_beds: 2,
      owner_amount: 70,
      archived: false,
    });
    expect(find(data.properties, "a")).toMatchObject({
      archived: true,
      merged_into: "b",
    });
    expect(data.jobs.map((j) => j.property_id)).toEqual(["b", "b"]);
    // The job that waits follows the kept place.
    expect(find(data.jobs, "j2")).toMatchObject({
      charged_amount: 70,
      double_beds: 2,
    });
    expect(data.default_schedule).toEqual({ b: ["anna"] });
    expect(groups()).toEqual([]);
  });

  it("keeps the Krossbooking label and its link, whichever place is kept", () => {
    const link = {
      external_account: "a7c2-mine",
      external_hotel: "demo-centre",
      external_room_id: "13",
    };
    load([place("a", link), byHand("p", SETTINGS)]);
    expect(groups()[0].keep.id).toBe("p");
    mergeAll();
    expect(find(readStoreSnapshot().properties, "p")).toMatchObject({
      ...SETTINGS,
      ...link,
      external_source: "krossbooking",
      address: "Via Esempio 1",
      archived: false,
    });

    // The other way round: the place from Krossbooking has the settings.
    load([place("a", { ...link, ...SETTINGS }), byHand("p")]);
    expect(groups()[0].keep.id).toBe("a");
    mergeAll();
    expect(find(readStoreSnapshot().properties, "a")).toMatchObject({
      ...link,
      external_source: "krossbooking",
    });
  });

  it("takes the link that knows the hotel", () => {
    const [older, newer] = [
      { external_account: "a7c2-mine", external_room_id: "13" },
      {
        external_account: "b1f0-other",
        external_hotel: "demo-centre",
        external_room_id: "13",
      },
    ];
    load([place("a", newer), place("b", { ...older, ...SETTINGS })]);
    expect(groups()[0].keep.id).toBe("b");
    mergeAll();
    expect(find(readStoreSnapshot().properties, "b")).toMatchObject(newer);
  });

  it("two jobs for one cleaning become one, with the cleaners of both", () => {
    load(
      [place("a"), place("b", SETTINGS)],
      [
        job("j1", {
          job_assignments: [cleaner("anna")],
          krossbooking: kb("2099-06-10"),
        }),
        job("j2", {
          property_id: "b",
          krossbooking: kb("2099-06-10", ["2099-06-09"]),
        }),
      ]
    );
    mergeAll();
    const { jobs } = readStoreSnapshot();
    expect(jobs).toHaveLength(2);
    expect(find(jobs, "j1")).toMatchObject({
      property_id: "b",
      status: "pending",
      krossbooking: { listed_on: [TODAY, "2099-06-09"] },
    });
    expect(find(jobs, "j2")).toMatchObject({
      status: "cancelled",
      krossbooking: { listed_on: [] },
    });
  });

  it("keeps two jobs for different guests", () => {
    load(
      [place("a"), place("b", SETTINGS)],
      [
        job("j1", { krossbooking: kb("2099-06-10") }),
        job("j2", { property_id: "b", krossbooking: kb("2099-06-14") }),
      ]
    );
    mergeAll();
    const { jobs } = readStoreSnapshot();
    expect(jobs.every((j) => j.status === "pending")).toBe(true);
    expect(jobs.map((j) => j.property_id)).toEqual(["b", "b"]);
  });

  it("changes only the groups the owner confirmed", () => {
    load([
      place("a"),
      place("b"),
      place("c", { name: "Loft" }),
      place("d", { name: "Loft" }),
    ]);
    mergeDuplicatePlaces([groups()[0]], TODAY);
    expect(groups()).toHaveLength(1);
  });
});

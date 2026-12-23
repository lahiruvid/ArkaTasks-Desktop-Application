import { expect, it } from "vitest";
import { scheduleSections } from "@/lib/schedule-sections";
import type { Job, Property, ScheduleOrder } from "@/types/database";

const DAY = "2026-12-23";
const place = (id: string) =>
  ({ id, name: `Place ${id}`, external_source: "krossbooking" }) as Property;
const job = (id: string, date: string, time: string | null) =>
  ({
    property_id: id,
    date: DAY,
    status: "pending",
    job_assignments: [],
    krossbooking: {
      check_in_date: date,
      check_in_time: time,
      listed_on: [DAY],
    },
  }) as unknown as Job;
const jobs: Record<string, Job> = {
  later: job("later", "2026-12-24", "09:00"),
  latest: job("latest", "2026-12-27", null),
  noTime: job("noTime", DAY, null),
  afternoon: job("afternoon", DAY, "16:00"),
  noon: job("noon", DAY, "12:00"),
};

const sections = (
  ids: string[],
  sort: "checkin" | "mine",
  order?: ScheduleOrder
) =>
  scheduleSections({
    places: ids.map(place),
    day: DAY,
    sorts: { krossbooking: sort, own: "name" },
    order,
    recordOf: (id) => jobs[id],
    activeJobOf: () => undefined,
  });
const rows = (all: ReturnType<typeof sections>) =>
  all[0].groups.map((g) => g.places.map((p) => p.id));

it("puts same-day check-ins on top, by arrival, whatever the owner sorts by", () => {
  const ids = ["latest", "noTime", "later", "afternoon", "noon"];
  expect(rows(sections(ids, "checkin"))).toEqual([
    ["noon", "afternoon", "noTime"],
    ["later", "latest"],
  ]);
  const order = {
    krossbooking: {
      ids: ["noTime", "latest", "later", "noon"],
      updated_at: "",
    },
  };
  const mine = sections(ids, "mine", order);
  expect(rows(mine)).toEqual([
    ["noon", "afternoon", "noTime"],
    ["latest", "later"],
  ]);
  expect(mine[0].groups.map((g) => g.canMove)).toEqual([false, true]);
  expect(mine[0].groups.map((g) => g.heading)).toEqual([
    "Same-day check-in (3): clean these first",
    "Other check-outs (2)",
  ]);
});

it("always has both sections", () => {
  const [krossbooking, own] = sections([], "checkin");
  expect(krossbooking).toMatchObject({ count: 0, groups: [] });
  expect(own).toMatchObject({ title: "Added by you", count: 0 });
});

it("has no heading for the others when nobody arrives on the same day", () => {
  expect(sections(["later"], "checkin")[0].groups[0].heading).toBe("");
});

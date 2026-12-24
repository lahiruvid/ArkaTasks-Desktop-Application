import { describe, expect, it } from "vitest";
import { hotelBook } from "@/lib/krossbooking-hotels";
import { arrangedPlaces, scheduleSections } from "@/lib/schedule-sections";
import type { Job, Property, ScheduleOrder } from "@/types/database";

const DAY = "2026-12-23";
const place = (id: string) =>
  ({ id, name: `Place ${id}`, external_source: "krossbooking" }) as Property;
const job = (
  id: string,
  date: string,
  time: string | null,
  { hotel_id = "demo-centre", cleaners = 0 } = {}
) =>
  ({
    property_id: id,
    date: DAY,
    status: "pending",
    job_assignments: Array(cleaners).fill({}),
    krossbooking: {
      check_in_date: date,
      check_in_time: time,
      listed_on: [DAY],
      hotel_id,
    },
  }) as unknown as Job;
const jobs: Record<string, Job> = {
  later: job("later", "2026-12-24", "09:00", { cleaners: 1 }),
  latest: job("latest", "2026-12-27", null),
  noTime: job("noTime", DAY, null),
  afternoon: job("afternoon", DAY, "16:00"),
  noon: job("noon", DAY, "12:00", { cleaners: 2 }),
  station: job("station", "2026-12-24", null, { hotel_id: "demo-station" }),
  stationNow: job("stationNow", DAY, "15:00", { hotel_id: "demo-station" }),
  ten: job("ten", DAY, null, { hotel_id: "demo-ten" }),
  unknown: {
    ...job("unknown", DAY, null, { hotel_id: "" }),
    krossbooking: { listed_on: [DAY], account_id: "elsewhere" },
  } as unknown as Job,
};
const name = (text: string) => ({ name: text, updated_at: "" });
const hotels = hotelBook({
  "demo-centre": name("Hotel 2"),
  "demo-station": name("Hotel 1"),
  "demo-ten": name("Hotel 10"),
});

const sections = (
  ids: string[],
  sort: "checkin" | "mine" = "checkin",
  order?: ScheduleOrder
) =>
  scheduleSections({
    places: ids.map(place),
    day: DAY,
    sorts: { krossbooking: sort, own: "name" },
    order,
    hotels,
    recordOf: (id) => jobs[id],
    activeJobOf: () => undefined,
  });
const ofKrossbooking = (...args: Parameters<typeof sections>) =>
  sections(...args)[0].groups;
const ids = (group: ReturnType<typeof ofKrossbooking>[number]) =>
  group.rows.map((row) => row.place.id);

describe("the hotels", () => {
  it("each have a group with a heading, sorted by name", () => {
    const groups = ofKrossbooking(["unknown", "ten", "noon", "station"]);
    expect(groups.map((g) => [g.heading?.name, ids(g)])).toEqual([
      ["Hotel 1", ["station"]],
      ["Hotel 2", ["noon"]],
      ["Hotel 10", ["ten"]],
      ["Hotel not known yet", ["unknown"]],
    ]);
  });

  it("say how many places are same-day and how many have no cleaner", () => {
    const [station, centre] = ofKrossbooking([
      ...["later", "latest", "noon", "noTime"],
      ...["station", "stationNow"],
    ]);
    expect(station.heading).toEqual({
      name: "Hotel 1",
      hotelId: "demo-station",
      count: 2,
      sameDay: 1,
      withoutCleaner: 2,
    });
    expect(centre.heading).toMatchObject({
      count: 4,
      sameDay: 2,
      withoutCleaner: 2,
    });
  });

  it("without a name show their ID once", () => {
    const [group] = scheduleSections({
      places: [place("noon")],
      day: DAY,
      sorts: { krossbooking: "checkin", own: "name" },
      order: undefined,
      hotels: hotelBook(),
      recordOf: (id) => jobs[id],
      activeJobOf: () => undefined,
    })[0].groups;
    expect(group.heading).toMatchObject({ name: "demo-centre", hotelId: "" });
  });
});

describe("the rows of a hotel", () => {
  const all = ["latest", "noTime", "later", "afternoon", "noon"];

  it("start with same-day check-ins by arrival, whatever the owner sorts by", () => {
    const [byCheckIn] = ofKrossbooking(all);
    const sameDay = ["noon", "afternoon", "noTime"];
    expect(ids(byCheckIn)).toEqual([...sameDay, "later", "latest"]);
    const [mine] = ofKrossbooking(all, "mine", {
      krossbooking: {
        ids: ["noTime", "latest", "later", "noon"],
        updated_at: "",
      },
    });
    expect(ids(mine)).toEqual([...sameDay, "latest", "later"]);
  });

  it("can be dragged, but not the same-day check-ins", () => {
    const [group] = ofKrossbooking(all);
    expect(group.rows.map((row) => row.canMove)).toEqual([
      ...[false, false, false],
      ...[true, true],
    ]);
  });
});

it("moving a row keeps the order of the other hotels", () => {
  const [krossbooking] = sections([
    "later",
    "latest",
    "noon",
    "station",
    "ten",
  ]);
  expect(arrangedPlaces(krossbooking, "hotel:demo-centre", 0, 1)).toEqual([
    "station",
    "latest",
    "later",
  ]);
});

it("always has both sections", () => {
  const [krossbooking, own] = sections([]);
  expect(krossbooking).toMatchObject({ count: 0, groups: [] });
  expect(own).toMatchObject({
    title: "Added by you",
    count: 0,
    groups: [{ heading: null, rows: [] }],
  });
});

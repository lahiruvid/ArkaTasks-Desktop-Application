import { beforeEach, expect, it, vi } from "vitest";
import { cleaningDay, shiftDay } from "@/lib/cleaning-day";
import * as connection from "@/lib/connection";
import { normalizeEmployee, normalizeProperty } from "@/lib/records";
import {
  addEmployee,
  addOwner,
  addProperty,
  applyDefaultScheduleToDay,
  archiveProperty,
  invalidateStoreCache,
  readStoreSnapshot,
  restoreAppData,
  saveCompanyNumbers,
  saveDayDetails,
  saveDefaultScheduleFromDay,
  saveScheduleOrder,
  saveSettings,
  updateProperty,
  upsertJobForPlace,
} from "@/lib/store";

const day = shiftDay(cleaningDay(), 1);
const place = normalizeProperty({ id: "p1", name: "Casa Olivo", owner: "" });
const anna = normalizeEmployee({ id: "e1", name: "Anna Example" });
const tick = () =>
  upsertJobForPlace({
    date: day,
    property: place,
    employeeIds: [anna.id],
    employees: [anna],
  });

beforeEach(() => {
  localStorage.clear();
  invalidateStoreCache();
  addProperty(place);
  addEmployee(anna);
  tick();
});

it("without the internet nothing can be changed", () => {
  const plan = readStoreSnapshot();
  expect(plan.jobs).toHaveLength(1);
  vi.spyOn(connection, "isOnline").mockReturnValue(false);

  const changes: Record<string, () => unknown> = {
    untick: () =>
      upsertJobForPlace({
        date: day,
        property: place,
        employeeIds: [],
        employees: [anna],
      }),
    "day details": () =>
      saveDayDetails({
        date: day,
        property: place,
        changes: { notes: "Keys at the bar" },
      }),
    "new place": () => addProperty({ ...place, id: "p2", name: "Loft" }),
    price: () => updateProperty(place.id, { ...place, owner_amount: 80 }),
    archive: () => archiveProperty(place.id),
    owner: () => addOwner("Owner One"),
    default: () => saveDefaultScheduleFromDay(day),
    "apply default": () => applyDefaultScheduleToDay(day),
    order: () => saveScheduleOrder("own", [place.id]),
    company: () => saveSettings({ company_name: "Another name" }),
    numbers: () => saveCompanyNumbers([{ name: "Office", phone: "123" }]),
    backup: () => restoreAppData({ ...plan, jobs: [] }, "test"),
  };
  for (const [name, change] of Object.entries(changes)) {
    change();
    expect(readStoreSnapshot(), name).toEqual(plan);
  }
  expect(
    restoreAppData({ ...plan, jobs: [] }, "test", { allowShrink: true })
  ).toBe(false);
});

it("and with the internet it can be changed again", () => {
  const isOnline = vi.spyOn(connection, "isOnline").mockReturnValue(false);
  updateProperty(place.id, { ...place, owner_amount: 80 });
  isOnline.mockReturnValue(true);
  updateProperty(place.id, { ...place, owner_amount: 90 });
  expect(readStoreSnapshot().properties[0].owner_amount).toBe(90);
});

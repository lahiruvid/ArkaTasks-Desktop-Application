/** Finds places that are in the app more than once, and merges them when the owner agrees. */

import {
  isAssigned,
  isKrossbookingPlace,
  isSameCleaning,
  lastDayOf,
} from "@/lib/job-day";
import {
  computeJobCostsFromProperty,
  readStoreSnapshot,
  saveAppData,
  updateProperty,
} from "@/lib/store";
import type { AppData, Job, Property } from "@/types/database";

const normalize = (text: string) =>
  text.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** The same for the same room and address, whatever the spaces and capital letters. */
export const placeKey = (room: string, address: string | undefined): string =>
  `kb:${normalize(room)}|${normalize(address ?? "")}`;

const bedsOf = (p: Property) => p.single_beds + p.double_beds;

/** How much the owner has filled in for this place. */
function settingsCount(place: Property, data: AppData): number {
  const filled = [
    place.owner,
    place.size,
    place.owner_amount,
    place.employee_pay_amount,
    bedsOf(place),
    place.single_sheet_cost,
    place.double_sheet_cost,
    place.extra_sheet_cost,
    place.pillow_cost,
    place.extra_pillows,
    place.other_cost,
    data.default_schedule[place.id]?.length,
    data.jobs.some((j) => j.property_id === place.id && isAssigned(j)),
  ];
  return filled.filter(Boolean).length;
}

/** The copy to keep: in use, with the most of the owner's settings, then the oldest. */
export function bestPlace(places: Property[], data: AppData): Property {
  const count = new Map(places.map((p) => [p.id, settingsCount(p, data)]));
  const created = (p: Property) => p.created_at ?? "";
  return [...places].sort(
    (a, b) =>
      Number(!!a.archived) - Number(!!b.archived) ||
      (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0) ||
      created(a).localeCompare(created(b)) ||
      a.id.localeCompare(b.id)
  )[0];
}

export type DuplicateGroup = {
  keep: Property;
  others: Property[];
  /** False: they only have the same name. The owner has to say that it is one place. */
  isSure: boolean;
};

function groupBy<T>(items: T[], keyOf: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items)
    groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return [...groups.values()];
}

/** The room in Krossbooking. Empty: its hotel or its number is not known. */
const roomOf = ({ external_hotel, external_room_id }: Property): string =>
  external_hotel && external_room_id
    ? `${external_hotel}#${external_room_id}`
    : "";

const different = (places: Property[], of: (p: Property) => string): number =>
  new Set(places.map(of).filter(Boolean)).size;

/** Places with one name that can be the same: not at two addresses, and not two rooms. */
function sameNameGroups(places: Property[]): Property[][] {
  const addressOf = (p: Property) => normalize(p.address ?? "");
  // With two addresses or two rooms, a copy without an address could be either: left out.
  const isClear =
    different(places, addressOf) < 2 && different(places, roomOf) < 2;
  return isClear ? [places] : groupBy(places.filter(addressOf), addressOf);
}

/** Places that look the same. At least one of each group is from Krossbooking. */
export function findDuplicatePlaces(data: AppData): DuplicateGroup[] {
  const active = data.properties.filter((p) => !p.archived && !p.merged_into);
  const byRoom = groupBy(active, (p) => roomOf(p) || p.id);
  const sameRoom = byRoom.filter((copies) => copies.length > 1);
  const others = byRoom.filter((copies) => copies.length === 1).flat();
  const sameName = groupBy(others, (p) => normalize(p.name))
    .flatMap(sameNameGroups)
    .filter((group) => group.length > 1 && group.some(isKrossbookingPlace));
  return [...sameRoom, ...sameName]
    .map((group) => {
      const keep = bestPlace(group, data);
      return {
        keep,
        others: group.filter((p) => p !== keep),
        isSure: sameRoom.includes(group) || group.every((p) => p.address),
      };
    })
    .sort((a, b) => a.keep.name.localeCompare(b.keep.name));
}

/**
 * The link to Krossbooking for the kept place. It is a place from Krossbooking when one of the
 * two is. A room number only means something together with its hotel, so both come from one.
 */
function linkOf(keep: Property, other: Property) {
  const places = [keep, other];
  const link =
    places.find((p) => p.external_room_id && p.external_hotel) ??
    places.find((p) => p.external_room_id) ??
    (keep.external_account ? keep : other);
  return {
    external_source: keep.external_source ?? other.external_source,
    external_account: link.external_account,
    external_hotel: link.external_hotel,
    external_room_id: link.external_room_id,
  };
}

/** What the owner left empty on the kept place comes from the copy. */
function withSettingsOf(keep: Property, other: Property): Property {
  const beds = bedsOf(keep) > 0 ? keep : other;
  const address = keep.address || other.address || "";
  return {
    ...keep,
    ...linkOf(keep, other),
    address,
    external_key: keep.external_key || placeKey(keep.name, address),
    owner: keep.owner || other.owner,
    size: keep.size || other.size,
    owner_amount: keep.owner_amount || other.owner_amount,
    employee_pay_amount: keep.employee_pay_amount || other.employee_pay_amount,
    single_beds: beds.single_beds,
    double_beds: beds.double_beds,
    extra_pillows: keep.extra_pillows || other.extra_pillows,
    single_sheet_cost: keep.single_sheet_cost || other.single_sheet_cost,
    double_sheet_cost: keep.double_sheet_cost || other.double_sheet_cost,
    extra_sheet_cost: keep.extra_sheet_cost || other.extra_sheet_cost,
    pillow_cost: keep.pillow_cost || other.pillow_cost,
    other_cost: keep.other_cost || other.other_cost,
    product_cost: keep.other_cost || other.other_cost,
  };
}

/** A job of the copy, now for the kept place. Past days keep their prices. */
function moveJob(job: Job, from: Property, to: Property, today: string): Job {
  const moved = {
    ...job,
    property_id: to.id,
    updated_at: new Date().toISOString(),
  };
  if (lastDayOf(job) < today) return moved;
  const noBeds = job.single_beds + job.double_beds === 0;
  const single = noBeds ? to.single_beds : job.single_beds;
  const double = noBeds ? to.double_beds : job.double_beds;
  const isPrice = job.charged_amount === from.owner_amount;
  const isPay = job.employee_pay_amount === from.employee_pay_amount;
  const costs = noBeds ? computeJobCostsFromProperty(to, single, double) : {};
  return {
    ...moved,
    ...costs,
    single_beds: single,
    double_beds: double,
    owner_name: to.owner,
    charged_amount: isPrice ? to.owner_amount : job.charged_amount,
    employee_pay_amount: isPay
      ? to.employee_pay_amount
      : job.employee_pay_amount,
  };
}

const isSameJob = (a: Job, b: Job): boolean => {
  const checkIn = a.krossbooking?.check_in_date;
  if (checkIn && checkIn === b.krossbooking?.check_in_date)
    return a.date === b.date || !isAssigned(a) || !isAssigned(b);
  return a.date === b.date && isSameCleaning(a, b);
};

/** Two jobs for one cleaning: `keep` gets everything, `drop` stays only as a record. */
function joinJobs(keep: Job, drop: Job): { keep: Job; drop: Job } {
  const now = new Date().toISOString();
  const known = new Set(keep.job_assignments.map((a) => a.employee_id));
  const added = isAssigned(drop)
    ? drop.job_assignments.filter((a) => !known.has(a.employee_id))
    : [];
  const details = keep.krossbooking ?? drop.krossbooking;
  const listed_on = [
    ...new Set([
      ...(keep.krossbooking?.listed_on ?? []),
      ...(drop.krossbooking?.listed_on ?? []),
    ]),
  ].sort();
  return {
    keep: {
      ...keep,
      job_assignments: [...keep.job_assignments, ...added],
      notes: keep.notes || drop.notes,
      updated_at: now,
      ...(details && {
        krossbooking: {
          ...details,
          ...(details.listed_on && { listed_on }),
          changed_at: now,
        },
      }),
    },
    drop: {
      ...drop,
      status: "cancelled",
      updated_at: now,
      ...(drop.krossbooking && {
        krossbooking: {
          ...drop.krossbooking,
          check_in_date: null,
          listed_on: [],
          changed_at: now,
        },
      }),
    },
  };
}

function moveJobs(
  jobs: Job[],
  from: Property,
  to: Property,
  today: string
): Job[] {
  const result = new Map(jobs.map((job) => [job.id, job]));
  const isRecord = (j: Job) =>
    j.status === "cancelled" && j.krossbooking?.listed_on?.length === 0;
  for (const job of jobs) {
    if (job.property_id !== from.id || isRecord(job)) continue;
    const moved = moveJob(job, from, to, today);
    const twin = [...result.values()].find(
      (other) =>
        other.property_id === to.id &&
        !isRecord(other) &&
        isSameJob(other, moved)
    );
    if (!twin) {
      result.set(job.id, moved);
      continue;
    }
    // The one with cleaners wins. The other one stays where it is, as a record.
    const movedWins = isAssigned(moved) && !isAssigned(twin);
    const joined = movedWins ? joinJobs(moved, twin) : joinJobs(twin, moved);
    result.set(joined.keep.id, joined.keep);
    result.set(joined.drop.id, joined.drop);
  }
  return [...result.values()];
}

/** Merges each group into the place to keep. Nothing is deleted: the copies are archived. */
export function mergeDuplicatePlaces(groups: DuplicateGroup[], today: string) {
  for (const { keep, others } of groups) {
    for (const other of others) {
      const before = readStoreSnapshot().properties;
      const place = before.find((p) => p.id === keep.id);
      const copy = before.find((p) => p.id === other.id);
      if (!place || !copy) continue;
      updateProperty(place.id, withSettingsOf(place, copy));

      const data = readStoreSnapshot();
      const kept = data.properties.find((p) => p.id === place.id) ?? place;
      const { [copy.id]: copyDefault, ...schedule } = data.default_schedule;
      if (!schedule[kept.id]?.length && copyDefault?.length)
        schedule[kept.id] = copyDefault;
      saveAppData({
        properties: data.properties.map((p) =>
          p.id === copy.id
            ? {
                ...p,
                archived: true,
                merged_into: kept.id,
                updated_at: new Date().toISOString(),
              }
            : p
        ),
        jobs: moveJobs(data.jobs, copy, kept, today),
        default_schedule: schedule,
      });
    }
  }
}

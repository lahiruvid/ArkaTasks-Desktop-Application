/**
 * Copies the places that the desktop app pulled from Krossbooking (public.kb_properties)
 * into the owner's own places. Works on the web too, so every device shows them.
 *
 * Only name, beds and size come from Krossbooking. Prices, pillows, owner and "archived"
 * belong to the app's owner. Places added by hand are never touched, and nothing here
 * creates or changes jobs, employees or ticks.
 */

import {
  addProperty,
  archiveProperty,
  getAllJobs,
  getAllProperties,
  normalizeProperty,
  updateProperty,
} from "@/lib/store";
import { getSupabaseClient } from "@/lib/supabase";
import type { Job, Property, PropertySize } from "@/types/database";

/** The columns of public.kb_properties that are used here. */
export type KbPlaceRow = {
  source_key: string;
  name: string;
  single_beds: number;
  double_beds: number;
  size_hint: string | null;
  removed: boolean;
};

export type AppliedPlaces = {
  added: number;
  renamed: number;
  bedsChanged: number;
  archived: number;
  /** Gone from Krossbooking but kept, because a job from today on still uses it. */
  kept: number;
};

/**
 * Older than any real edit. If this device adds a place that another device already has,
 * the other device's copy (with the owner's prices) wins the merge.
 */
const ADDED_BY_SYNC = "2000-01-01T00:00:00.000Z";

/** Same source_key, same id, on every device: two devices never make two copies. */
export function placeIdFor(sourceKey: string): string {
  // cyrb53: a small, stable 53-bit hash. Not for security.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < sourceKey.length; i++) {
    const ch = sourceKey.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `kb_${hash.toString(36).padStart(11, "0")}`;
}

/** Only sizes that clearly match. Anything else stays empty for the owner to choose. */
export function sizeFromHint(hint: string | null): PropertySize {
  switch ((hint ?? "").trim().toLowerCase()) {
    case "monolocale":
    case "studio":
      return "Monolocale";
    case "bilocale":
      return "Bilocale";
    case "trilocale":
      return "Trilocale";
    case "quadrilocale":
      return "Quadrilocale";
    default:
      return "";
  }
}

export const isKrossbookingPlace = (
  place: Pick<Property, "external_source">
): boolean => place.external_source === "krossbooking";

function hasJobFrom(jobs: Job[], placeId: string, today: string): boolean {
  return jobs.some(
    (j) =>
      j.property_id === placeId && j.date >= today && j.status !== "cancelled"
  );
}

function localToday(): string {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Applies the pulled rows to this device's places. Running it again changes nothing. */
export function applyKrossbookingPlaces(
  rows: KbPlaceRow[],
  today = localToday()
): AppliedPlaces {
  const result: AppliedPlaces = {
    added: 0,
    renamed: 0,
    bedsChanged: 0,
    archived: 0,
    kept: 0,
  };
  const places = getAllProperties();
  const jobs = getAllJobs();
  const now = new Date().toISOString();

  for (const row of rows) {
    const id = placeIdFor(row.source_key);
    const size = sizeFromHint(row.size_hint);
    const link = {
      external_source: "krossbooking" as const,
      external_key: row.source_key,
      external_synced_at: now,
    };
    // By id as well: an old version of the app on another device can drop the link.
    const place =
      places.find((p) => p.external_key === row.source_key) ??
      places.find((p) => p.id === id);

    if (!place) {
      if (row.removed) continue;
      addProperty(
        normalizeProperty({
          id,
          name: row.name,
          single_beds: row.single_beds,
          double_beds: row.double_beds,
          size,
          created_at: now,
          updated_at: ADDED_BY_SYNC,
          ...link,
        })
      );
      result.added += 1;
      continue;
    }

    if (row.removed) {
      // Once only. If the owner restores the place later, it stays restored.
      if (place.external_removed) continue;
      updateProperty(place.id, { ...place, ...link, external_removed: true });
      if (place.archived) continue;
      if (hasJobFrom(jobs, place.id, today)) {
        result.kept += 1;
      } else {
        archiveProperty(place.id);
        result.archived += 1;
      }
      continue;
    }

    const renamed = place.name !== row.name;
    const bedsChanged =
      place.single_beds !== row.single_beds ||
      place.double_beds !== row.double_beds;
    const sizeChanged = size !== "" && place.size !== size;
    const linkChanged =
      place.external_key !== row.source_key || !!place.external_removed;
    if (!renamed && !bedsChanged && !sizeChanged && !linkChanged) continue;
    updateProperty(place.id, {
      ...place,
      name: row.name,
      single_beds: row.single_beds,
      double_beds: row.double_beds,
      size: size || place.size,
      ...link,
      // An explicit false also wins over an older `true` on another device.
      external_removed: false,
    });
    if (renamed) result.renamed += 1;
    if (bedsChanged) result.bedsChanged += 1;
  }
  return result;
}

/**
 * Reads public.kb_properties and applies it. Null when it cannot be read: offline, not
 * connected, or a database without the Krossbooking tables. Call it after a cloud pull.
 */
export async function refreshKrossbookingPlaces(): Promise<AppliedPlaces | null> {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return null;
    const { data, error } = await supabase
      .from("kb_properties")
      .select("source_key, name, single_beds, double_beds, size_hint, removed");
    if (error) return null;
    return applyKrossbookingPlaces((data ?? []) as KbPlaceRow[]);
  } catch {
    return null;
  }
}

import type { PropertySize } from "@/types/database";

/** The sizes that the owner can choose, the smallest one first. */
export const PROPERTY_SIZES: readonly PropertySize[] = [
  "Camera",
  "Monolocale",
  "Bilocale",
  "Trilocale",
  "Quadrilocale",
  "Quadrilocale +",
];

/** Older places can still have it. Nobody can choose it any more. */
const LEGACY_SIZE: PropertySize = "Doppia";

/** The size in saved data. Empty when there is none, or one that this version does not know. */
export function toPropertySize(raw: unknown): PropertySize {
  const text = String(raw ?? "").trim();
  return [...PROPERTY_SIZES, LEGACY_SIZE].find((size) => size === text) ?? "";
}

/** What the form offers: the size of an older place stays possible for that place. */
export const sizeChoices = (current: PropertySize): PropertySize[] =>
  current === LEGACY_SIZE
    ? [LEGACY_SIZE, ...PROPERTY_SIZES]
    : [...PROPERTY_SIZES];

/** What the linen and the extras of one cleaning cost. */

import type { Job, Property } from "@/types/database";

/** Day totals = beds × covers-per-bed from the property. */
function pillowCoversForDay(
  property: Pick<Property, "pillow_covers_single" | "pillow_covers_double">,
  singleBeds: number,
  doubleBeds: number
): { single: number; double: number } {
  const perSingle = Number(property.pillow_covers_single) || 0;
  const perDouble = Number(property.pillow_covers_double) || 0;
  return {
    single: singleBeds * perSingle,
    double: doubleBeds * perDouble,
  };
}

/** Optional day overrides for rates / pillows / flat costs. */
export type JobCostOverride = {
  pillow_covers_single?: number;
  pillow_covers_double?: number;
  extra_pillows?: number;
  single_sheet_cost?: number;
  double_sheet_cost?: number;
  pillow_cost?: number;
  /** Flat Extra sheet cost (€) for the day */
  extra_sheet_cost?: number;
  other_cost?: number;
};

/** Linen = bed rates + extra pillows; extra_sheet_cost / product = flat Money fields. */
export function computeJobCostsFromProperty(
  property: Pick<
    Property,
    | "single_sheet_cost"
    | "double_sheet_cost"
    | "extra_sheet_cost"
    | "pillow_cost"
    | "other_cost"
    | "bedsheet_cost"
    | "product_cost"
    | "single_beds"
    | "double_beds"
    | "pillow_covers_single"
    | "pillow_covers_double"
    | "extra_pillows"
  >,
  singleBeds: number,
  doubleBeds: number,
  override?: JobCostOverride
): {
  linen_cost: number;
  product_cost: number;
  extra_sheet_cost: number;
  pillow_count: number;
  pillow_covers_single: number;
  pillow_covers_double: number;
  extra_pillows: number;
} {
  const singleSheet =
    override?.single_sheet_cost !== undefined
      ? Number(override.single_sheet_cost) || 0
      : Number(property.single_sheet_cost) || 0;
  const doubleSheet =
    override?.double_sheet_cost !== undefined
      ? Number(override.double_sheet_cost) || 0
      : Number(property.double_sheet_cost) || 0;
  const extraSheetFlat =
    override?.extra_sheet_cost !== undefined
      ? Number(override.extra_sheet_cost) || 0
      : Number(property.extra_sheet_cost) || 0;
  const pillowRate =
    override?.pillow_cost !== undefined
      ? Number(override.pillow_cost) || 0
      : Number(property.pillow_cost) || 0;
  const other =
    override?.other_cost !== undefined
      ? Number(override.other_cost) || 0
      : property.other_cost !== undefined
        ? Number(property.other_cost) || 0
        : Number(property.product_cost) || 0;
  const rates = {
    pillow_covers_single:
      override?.pillow_covers_single !== undefined
        ? Number(override.pillow_covers_single) || 0
        : Number(property.pillow_covers_single) || 0,
    pillow_covers_double:
      override?.pillow_covers_double !== undefined
        ? Number(override.pillow_covers_double) || 0
        : Number(property.pillow_covers_double) || 0,
  };
  const covers = pillowCoversForDay(rates, singleBeds, doubleBeds);
  const extraPillows =
    override?.extra_pillows !== undefined
      ? Number(override.extra_pillows) || 0
      : Number(property.extra_pillows) || 0;
  const pillowCount = covers.single + covers.double + extraPillows;
  const linen =
    singleBeds * singleSheet +
    doubleBeds * doubleSheet +
    extraPillows * pillowRate;
  const hasOverrideRates =
    override?.single_sheet_cost !== undefined ||
    override?.double_sheet_cost !== undefined ||
    override?.pillow_cost !== undefined;
  const propHasUnitRates =
    (property.single_sheet_cost != null &&
      Number(property.single_sheet_cost) !== 0) ||
    (property.double_sheet_cost != null &&
      Number(property.double_sheet_cost) !== 0) ||
    (property.pillow_cost != null && Number(property.pillow_cost) !== 0);
  const linenFinal =
    !hasOverrideRates &&
    !propHasUnitRates &&
    singleSheet === 0 &&
    doubleSheet === 0 &&
    pillowRate === 0
      ? Number(property.bedsheet_cost) || 0
      : linen;
  return {
    linen_cost: Math.round(linenFinal * 100) / 100,
    product_cost: Math.round(other * 100) / 100,
    extra_sheet_cost: Math.round(extraSheetFlat * 100) / 100,
    pillow_count: pillowCount,
    pillow_covers_single: covers.single,
    pillow_covers_double: covers.double,
    extra_pillows: extraPillows,
  };
}

/** True when Day details saved sheet/pillow rates on this job. */
export function jobHasDayRateOverrides(
  j: Pick<Job, "single_sheet_cost" | "double_sheet_cost" | "pillow_cost"> | null
): boolean {
  if (!j) return false;
  return (
    j.single_sheet_cost !== undefined ||
    j.double_sheet_cost !== undefined ||
    j.pillow_cost !== undefined
  );
}

/** The same amount of money: only a rounding error apart. */
export function nearlyEqualMoney(a: number, b: number): boolean {
  return Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005;
}

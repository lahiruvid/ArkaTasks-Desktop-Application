/** The window of a place: its boxes hold text, the place itself has numbers. */

import {
  employeePayOf,
  ownerAmountOf,
  productCostOf,
} from "@/lib/place-prices";
import { toPropertySize } from "@/lib/property-sizes";
import type { Property, PropertySize } from "@/types/database";

export type PlaceForm = {
  owner: string;
  name: string;
  address: string;
  size: PropertySize;
  single_beds: string;
  double_beds: string;
  pillow_covers_single: string;
  pillow_covers_double: string;
  extra_pillows: string;
  owner_amount: string;
  employee_pay_amount: string;
  single_sheet_cost: string;
  double_sheet_cost: string;
  extra_sheet_cost: string;
  pillow_cost: string;
  product_cost: string;
};

export type NumberName = Exclude<
  keyof PlaceForm,
  "owner" | "name" | "address" | "size"
>;

/** A new place. The pillows are already the usual ones. */
export const emptyPlaceForm = (): PlaceForm => ({
  owner: "",
  name: "",
  address: "",
  size: "",
  single_beds: "",
  double_beds: "",
  pillow_covers_single: "1",
  pillow_covers_double: "2",
  extra_pillows: "0",
  owner_amount: "",
  employee_pay_amount: "",
  single_sheet_cost: "",
  double_sheet_cost: "",
  extra_sheet_cost: "",
  pillow_cost: "",
  product_cost: "",
});

export const placeToForm = (place: Property): PlaceForm => ({
  owner: place.owner,
  name: place.name,
  address: place.address ?? "",
  size: toPropertySize(place.size),
  single_beds: String(place.single_beds ?? 0),
  double_beds: String(place.double_beds ?? 0),
  pillow_covers_single: String(place.pillow_covers_single ?? 0),
  pillow_covers_double: String(place.pillow_covers_double ?? 0),
  extra_pillows: String(place.extra_pillows ?? 0),
  owner_amount: String(ownerAmountOf(place)),
  employee_pay_amount: String(employeePayOf(place)),
  single_sheet_cost: String(place.single_sheet_cost ?? 0),
  double_sheet_cost: String(place.double_sheet_cost ?? 0),
  extra_sheet_cost: String(place.extra_sheet_cost ?? 0),
  pillow_cost: String(place.pillow_cost ?? 0),
  product_cost: String(productCostOf(place)),
});

const countOf = (text: string): number => parseInt(text, 10) || 0;
const moneyOf = (text: string): number => parseFloat(text) || 0;

/** An empty box is zero. */
const numbersOf = (form: PlaceForm): Record<NumberName, number> => ({
  single_beds: countOf(form.single_beds),
  double_beds: countOf(form.double_beds),
  pillow_covers_single: countOf(form.pillow_covers_single),
  pillow_covers_double: countOf(form.pillow_covers_double),
  extra_pillows: countOf(form.extra_pillows),
  owner_amount: moneyOf(form.owner_amount),
  employee_pay_amount: moneyOf(form.employee_pay_amount),
  single_sheet_cost: moneyOf(form.single_sheet_cost),
  double_sheet_cost: moneyOf(form.double_sheet_cost),
  extra_sheet_cost: moneyOf(form.extra_sheet_cost),
  pillow_cost: moneyOf(form.pillow_cost),
  product_cost: moneyOf(form.product_cost),
});

/** How many × price = total */
export type CostLine = { count: number; price: number; total: number };

export type PlaceCosts = {
  singleBeds: CostLine;
  doubleBeds: CostLine;
  /** Only the pillows on top: the price of a bed has its own pillows in it. */
  extraPillows: CostLine;
  /** Only for a place from the first version. See `fixedLinenOf`. */
  fixedLinen: number;
  /** The four above together */
  linen: number;
  extraSheets: number;
  extra: number;
  /** Linen, extra sheets and extra cost */
  total: number;
  owner: number;
  employee: number;
};

const costLine = (count: number, price: number): CostLine => ({
  count,
  price,
  total: count * price,
});

type BedPrices = Pick<
  Property,
  "single_sheet_cost" | "double_sheet_cost" | "pillow_cost"
>;

const hasBedPrices = (prices: BedPrices): boolean =>
  prices.single_sheet_cost > 0 ||
  prices.double_sheet_cost > 0 ||
  prices.pillow_cost > 0;

/** The first version had one price for all the linen. It counts until a bed has a price. */
const fixedLinenOf = (typed: BedPrices, saved: Property | undefined): number =>
  saved && !hasBedPrices(saved) && !hasBedPrices(typed)
    ? saved.bedsheet_cost
    : 0;

/** What one clean costs with the numbers in the window. `saved`: the place, if there is one. */
export function placeCosts(form: PlaceForm, saved?: Property): PlaceCosts {
  const numbers = numbersOf(form);
  const singleBeds = costLine(numbers.single_beds, numbers.single_sheet_cost);
  const doubleBeds = costLine(numbers.double_beds, numbers.double_sheet_cost);
  const extraPillows = costLine(numbers.extra_pillows, numbers.pillow_cost);
  const fixedLinen = fixedLinenOf(numbers, saved);
  const linen =
    singleBeds.total + doubleBeds.total + extraPillows.total + fixedLinen;
  const extraSheets = numbers.extra_sheet_cost;
  const extra = numbers.product_cost;
  return {
    singleBeds,
    doubleBeds,
    extraPillows,
    fixedLinen,
    linen,
    extraSheets,
    extra,
    total: linen + extraSheets + extra,
    owner: numbers.owner_amount,
    employee: numbers.employee_pay_amount,
  };
}

/** `saved`: the place, when the owner changes one. */
export function formToPlace(
  form: PlaceForm,
  id: string,
  saved?: Property
): Property {
  const numbers = numbersOf(form);
  return {
    id,
    owner: form.owner.trim(),
    name: form.name.trim(),
    address: form.address.trim(),
    size: form.size,
    ...numbers,
    beds: numbers.single_beds + numbers.double_beds,
    amount: numbers.owner_amount,
    // The window has one box for the extra cost. The old list with names stays as it is.
    extra_costs: saved?.extra_costs ?? [],
    other_cost: numbers.product_cost,
    bedsheet_cost: placeCosts(form, saved).linen,
  };
}

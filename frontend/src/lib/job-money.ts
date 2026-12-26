/**
 * What an owner pays for a cleaning, and what its cleaners get. The dashboard, the reports and
 * their PDFs all add up here, so they always say the same.
 */

import { formatCurrency } from "@/lib/utils";
import type { Job, Property, ReportRow } from "@/types/database";

/** The price of the place, and what its owner pays on top of it. */
export type OwnerCosts = Pick<
  ReportRow,
  | "placePrice"
  | "extraPillows"
  | "extraPillowCost"
  | "productCost"
  | "extraSheetCost"
>;

const amount = (value: number | undefined): number => Number(value) || 0;

/** `place`: a job without its own price for a pillow has the one of its place. */
export function ownerCosts(
  job: Job,
  place: Pick<Property, "pillow_cost"> | undefined
): OwnerCosts {
  const extraPillows = amount(job.extra_pillows);
  const pillowPrice = amount(job.pillow_cost ?? place?.pillow_cost);
  return {
    placePrice: amount(job.charged_amount),
    extraPillows,
    extraPillowCost: Math.round(extraPillows * pillowPrice * 100) / 100,
    productCost: amount(job.product_cost),
    extraSheetCost: amount(job.extra_sheet_cost),
  };
}

export const ownerTotal = (costs: OwnerCosts): number =>
  costs.placePrice +
  costs.extraPillowCost +
  costs.productCost +
  costs.extraSheetCost;

/** What is in the total next to the price of the place. Empty: nothing. */
export function extrasNote(costs: OwnerCosts): string {
  const { extraPillows, extraPillowCost, extraSheetCost, productCost } = costs;
  const parts: [string, number][] = [
    [`Cuscini extra ×${extraPillows}`, extraPillowCost],
    ["Costo lenzuola extra", extraSheetCost],
    ["Costo extra", productCost],
  ];
  return parts
    .filter(([, cost]) => cost > 0)
    .map(([label, cost]) => `${label} ${formatCurrency(cost)}`)
    .join(" · ");
}

/** What all cleaners of a job get together. */
export const cleanersPay = (job: Job): number =>
  amount(job.employee_pay_amount ?? job.charged_amount);

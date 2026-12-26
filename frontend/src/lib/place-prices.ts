/** What one clean of a place costs, also for places that an old version saved. */

import type { Property } from "@/types/database";

/** The flat extra cost. Old places have it under another name, or as a list. */
export function productCostOf(p: Property): number {
  if (p.product_cost !== undefined && p.product_cost !== null) {
    return Number(p.product_cost) || 0;
  }
  if (p.other_cost !== undefined && p.other_cost !== null) {
    return Number(p.other_cost) || 0;
  }
  return (p.extra_costs ?? []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
}

export function ownerAmountOf(p: Property): number {
  return Number(p.owner_amount ?? p.amount) || 0;
}

export function employeePayOf(p: Property): number {
  if (p.employee_pay_amount !== undefined && p.employee_pay_amount !== null) {
    return Number(p.employee_pay_amount) || 0;
  }
  return ownerAmountOf(p);
}

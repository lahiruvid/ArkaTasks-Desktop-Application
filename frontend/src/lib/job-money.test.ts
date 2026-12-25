import { expect, it } from "vitest";
import {
  cleanersPay,
  extrasNote,
  ownerCosts,
  ownerTotal,
} from "@/lib/job-money";
import type { Job } from "@/types/database";

const job = (extra: Partial<Job>) => extra as Job;
/** `formatCurrency` writes a space that does not break the line. */
const plain = (text: string) => text.replace(/\s/g, " ");

it("adds the extras to the price of the place", () => {
  const costs = ownerCosts(
    job({
      charged_amount: 60,
      extra_pillows: 3,
      pillow_cost: 1.5,
      product_cost: 5,
      extra_sheet_cost: 2.25,
      // The linen is what it costs, not what the owner of the place pays.
      linen_cost: 8,
    }),
    { pillow_cost: 9 }
  );
  expect(ownerTotal(costs)).toBe(60 + 4.5 + 5 + 2.25);
  expect(plain(extrasNote(costs))).toBe(
    "Cuscini extra ×3 4,50 € · Costo lenzuola extra 2,25 € · Costo extra 5,00 €"
  );
});

it("a cleaning without extras costs its price", () => {
  const costs = ownerCosts(job({ charged_amount: 60 }), undefined);
  expect([ownerTotal(costs), extrasNote(costs)]).toEqual([60, ""]);
});

it("takes the price of a pillow from the place when the day has none", () => {
  const costs = ownerCosts(job({ extra_pillows: 2 }), { pillow_cost: 1.25 });
  expect(costs.extraPillowCost).toBe(2.5);
});

it("cleaners get nothing when that is what the owner typed", () => {
  expect(cleanersPay(job({ charged_amount: 60 }))).toBe(60);
  expect(cleanersPay(job({ charged_amount: 60, employee_pay_amount: 0 }))).toBe(
    0
  );
});

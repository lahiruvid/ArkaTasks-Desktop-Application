import { describe, expect, it } from "vitest";
import {
  emptyPlaceForm,
  formToPlace,
  placeCosts,
  placeToForm,
  type PlaceForm,
} from "@/lib/place-form";
import { normalizeProperty } from "@/lib/records";

const typed: PlaceForm = {
  ...emptyPlaceForm(),
  owner: "Owner One",
  name: " Casa Olivo ",
  size: "Camera",
  single_beds: "1",
  double_beds: "2",
  extra_pillows: "1",
  single_sheet_cost: "5",
  double_sheet_cost: "8",
  pillow_cost: "1.5",
  product_cost: "3",
  owner_amount: "60",
  employee_pay_amount: "35",
};

describe("the window of a place", () => {
  it("shows how the total comes together", () => {
    expect(placeCosts({ ...typed, extra_sheet_cost: "0.25" })).toEqual({
      singleBeds: { count: 1, price: 5, total: 5 },
      doubleBeds: { count: 2, price: 8, total: 16 },
      extraPillows: { count: 1, price: 1.5, total: 1.5 },
      fixedLinen: 0,
      linen: 22.5,
      extraSheets: 0.25,
      extra: 3,
      total: 25.75,
      owner: 60,
      employee: 35,
    });
    // The two pillows of a double bed are in its price, and an empty box is zero.
    expect(placeCosts(emptyPlaceForm()).total).toBe(0);
  });

  it("makes a place with the usual pillows", () => {
    expect(formToPlace(typed, "p_1")).toMatchObject({
      id: "p_1",
      name: "Casa Olivo",
      beds: 3,
      pillow_covers_single: 1,
      pillow_covers_double: 2,
      amount: 60,
      extra_costs: [],
      other_cost: 3,
      product_cost: 3,
      bedsheet_cost: 22.5,
    });
  });

  it("gives back the place that it opened", () => {
    const place = normalizeProperty({
      ...formToPlace(typed, "p_1"),
      address: "Via Esempio 12",
      extra_costs: [{ id: "x", label: "Soap", amount: 3 }],
    });
    expect(place).toMatchObject(
      formToPlace(placeToForm(place), place.id, place)
    );
  });

  it("keeps the one linen price of the first version, until a bed has a price", () => {
    const old = normalizeProperty({
      ...formToPlace(emptyPlaceForm(), "p_1"),
      bedsheet_cost: 20,
    });
    const form = { ...placeToForm(old), owner_amount: "75" };
    expect(formToPlace(form, old.id, old).bedsheet_cost).toBe(20);
    expect(placeCosts(form, old)).toMatchObject({ fixedLinen: 20, total: 20 });

    const priced = { ...form, double_beds: "2", double_sheet_cost: "8" };
    const next = formToPlace(priced, old.id, old);
    expect(next.bedsheet_cost).toBe(16);
    // These 16 euros were for the beds: they go when the price of a bed goes.
    const cleared = { ...placeToForm(next), double_sheet_cost: "0" };
    expect(formToPlace(cleared, next.id, next).bedsheet_cost).toBe(0);
  });
});

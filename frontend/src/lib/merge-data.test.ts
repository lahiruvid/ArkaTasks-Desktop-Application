// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { edited } from "@/lib/field-times";
import { mergeAppData } from "@/lib/merge-data";
import type { AppData, Owner, Property } from "@/types/database";
import { normalizeProperty } from "@/lib/records";

const DAY_1 = "2026-12-01T08:00:00.000Z";
const DAY_2 = "2026-12-02T08:00:00.000Z";
const place = (extra: Partial<Property>) =>
  normalizeProperty({
    id: "p1",
    name: "Casa Olivo",
    updated_at: DAY_1,
    ...extra,
  });
const data = (parts: Partial<AppData>): AppData => ({
  properties: [],
  employees: [],
  jobs: [],
  owners: [],
  default_schedule: {},
  settings: { company_name: "Example", whatsapp: null, phone_link: null },
  ...parts,
});

describe("a computer with an older version", () => {
  it("does not take away a size that it does not know", () => {
    const camera = data({ properties: [place({ size: "Camera" })] });
    for (const updated_at of [DAY_1, DAY_2]) {
      const older = data({ properties: [place({ size: "", updated_at })] });
      for (const merged of [
        mergeAppData(camera, older, "cloud"),
        mergeAppData(older, camera, "local"),
      ])
        expect(merged.properties[0].size).toBe("Camera");
    }
  });

  it("does not take away what it does not know, and gets no price wrong", () => {
    const known = data({
      properties: [
        edited(place({ external_hotel: "demo-hotel" }), {
          ...place({ external_hotel: "demo-hotel" }),
          owner_amount: 95,
        }),
      ],
    });
    const older = data({
      properties: [place({ updated_at: "2099-01-01T08:00:00.000Z" })],
    });
    expect(mergeAppData(known, older).properties[0]).toMatchObject({
      external_hotel: "demo-hotel",
      // Its owner has saved this place later, with everything he saw there.
      owner_amount: 0,
    });
  });
});

describe("what the owner takes away", () => {
  const linked = place({ external_source: "krossbooking", external_key: "k" });
  const removed = edited(linked, { ...linked, external_source: undefined });

  it.each(["local", "cloud"] as const)("stays away (%s)", (prefer) => {
    const [a, b] = [data({ properties: [linked] }), removed];
    const merged = mergeAppData(a, data({ properties: [b] }), prefer);
    expect(merged.properties[0].external_source).toBeUndefined();
    const other = mergeAppData(data({ properties: [b] }), a, prefer);
    expect(other.properties).toEqual(merged.properties);
  });
});

it("an owner that both computers have found in a place is one owner", () => {
  const owner = (id: string, whatsapp: string | null): Owner => ({
    id,
    name: "Owner One",
    whatsapp,
  });
  const mine = data({ owners: [owner("o_2", null)] });
  const number = edited(owner("o_1", null), owner("o_1", "390000000001"));
  const theirs = data({ owners: [number] });
  for (const merged of [
    mergeAppData(mine, theirs, "local"),
    mergeAppData(theirs, mine, "local"),
  ])
    expect(merged.owners).toMatchObject([
      { id: "o_1", whatsapp: "390000000001" },
    ]);
});

// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mergeAppData } from "@/lib/merge-data";
import { normalizeProperty } from "@/lib/store";
import type { AppData, Property } from "@/types/database";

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
  settings: {
    company_name: "Example",
    whatsapp: null,
    phone_link: null,
    owner_phone_link: null,
  },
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
});

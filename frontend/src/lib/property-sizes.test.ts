import { expect, it } from "vitest";
import {
  PROPERTY_SIZES,
  sizeChoices,
  toPropertySize,
} from "@/lib/property-sizes";

it("reads every size, also the one of older places, and nothing else", () => {
  for (const size of [...PROPERTY_SIZES, "Doppia"])
    expect(toPropertySize(` ${size} `)).toBe(size);
  for (const other of [undefined, null, "", "camera", 3])
    expect(toPropertySize(other)).toBe("");
});

it("offers a room first, and the old size only to a place that has it", () => {
  expect(sizeChoices("")[0]).toBe("Camera");
  expect(sizeChoices("Bilocale")).not.toContain("Doppia");
  expect(sizeChoices("Doppia")[0]).toBe("Doppia");
});

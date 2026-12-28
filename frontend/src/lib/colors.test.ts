import { describe, expect, it } from "vitest";
import { lightShade, rgbOf } from "@/lib/colors";

/** The contrast of white and a see-through colour on it, as in the WCAG */
function contrastOnWhite(shade: string): number {
  const [red, green, blue, opacity] = shade.match(/[\d.]+/g)!.map(Number);
  const [r, g, b] = [red, green, blue].map((part) => {
    const c = (255 - opacity * (255 - part)) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

describe("a light shade", () => {
  it("is equally easy to see for every colour that a cleaner gets", () => {
    for (const color of [
      ...["#0d9488", "#0891b2", "#7c3aed", "#dc2626", "#ea580c"],
      ...["#2563eb", "#059669", "#db2777", "#ca8a04", "#4f46e5"],
      ...["#0e7490", "#b45309", "#be123c", "#15803d", "#6d28d9"],
    ]) {
      const contrast = contrastOnWhite(lightShade(color));
      expect(contrast, color).toBeGreaterThan(1.18);
      expect(contrast, color).toBeLessThan(1.22);
    }
  });

  it("never hides what is under it", () => {
    expect(lightShade("#ffffff")).toBe("rgb(255 255 255 / 0.400)");
  });

  it("is grey when the colour is not a colour", () => {
    for (const text of ["", "red", "#12345", "#0d9488), url(//example.com"])
      expect(lightShade(text)).toMatch(/^rgb\(100 116 139 \/ 0\.\d+\)$/);
  });
});

it("reads the parts of a colour", () => {
  expect(rgbOf("#1D4ed8")).toEqual([29, 78, 216]);
  expect(rgbOf("1d4ed8")).toBeNull();
});

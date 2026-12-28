import { describe, expect, it } from "vitest";
import { toPdfText } from "@/lib/pdf-text";

describe("a name in a PDF", () => {
  it("stays as it is with the letters and signs of Western Europe", () => {
    for (const name of [
      "Città Alta, 3° piano",
      "L’Attico d’Oro – “Blu”",
      "Zoë & Søren (50 €)",
    ])
      expect(toPdfText(name)).toBe(name);
  });

  it("loses what the font does not have, and nothing else", () => {
    expect(toPdfText("Casa 🏠 Rosa ❤️")).toBe("Casa Rosa");
    expect(toPdfText("Villa\u200b Zero")).toBe("Villa Zero");
    expect(toPdfText("Suite Dvořák")).toBe("Suite Dvorák");
    expect(toPdfText("Łuna 2")).toBe("?una 2");
  });

  it("has an accent as one sign, however it was typed", () => {
    expect(toPdfText("Citta\u0300")).toBe("Città");
  });
});

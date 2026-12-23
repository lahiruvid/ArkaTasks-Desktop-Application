import { expect, it } from "vitest";
import { firstName, shortenToFit } from "@/lib/short-name";

it("takes the first name, without shouting", () => {
  expect(firstName("  Anna  Moretti")).toBe("Anna");
  expect(firstName("KARIM PERERA")).toBe("Karim");
  expect(firstName("J")).toBe("J");
  expect(firstName("")).toBe("");
});

it("cuts a name that does not fit, but keeps at least four letters", () => {
  const upTo = (length: number) => (text: string) => text.length <= length;
  expect(shortenToFit("Alessandra", upTo(10))).toBe("Alessandra");
  expect(shortenToFit("Alessandra", upTo(9))).toBe("Alessa...");
  expect(shortenToFit("Alessandra", upTo(1))).toBe("Ales...");
  expect(shortenToFit("Anna", upTo(1))).toBe("Anna");
});

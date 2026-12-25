import { describe, expect, it } from "vitest";
import {
  listRecipients,
  mergeCompanyNumbers,
  MOST_NUMBERS,
} from "@/lib/company-numbers";

const numbers = (day: number, ...phones: string[]) => ({
  list: phones.map((phone) => ({ name: "", phone })),
  updated_at: `2026-12-0${day}T00:00:00.000Z`,
});

describe("mergeCompanyNumbers", () => {
  it("takes the newest list, also when it is empty", () => {
    const [older, newer] = [numbers(1, "390000000101"), numbers(2)];
    expect(mergeCompanyNumbers(older, newer)).toEqual(newer);
    expect(mergeCompanyNumbers(newer, older)).toEqual(newer);
  });

  it("keeps the list that only one device has", () => {
    const mine = numbers(1, "390000000101");
    expect(mergeCompanyNumbers(mine, undefined)).toEqual(mine);
    expect(mergeCompanyNumbers(undefined, mine)).toEqual(mine);
    expect(mergeCompanyNumbers(undefined)).toBeUndefined();
  });

  it("ignores data that is not a number", () => {
    const updated_at = "2026-12-01T00:00:00.000Z";
    const list = [null, "text", { name: "Office" }, { phone: " 39 1 " }];
    expect(mergeCompanyNumbers({ list, updated_at })?.list).toEqual([
      { name: "", phone: "39 1" },
    ]);
    expect(mergeCompanyNumbers({ list: "text", updated_at })).toBeUndefined();
    const many = numbers(1, ...Array<string>(99).fill("390000000101"));
    expect(mergeCompanyNumbers(many)?.list).toHaveLength(MOST_NUMBERS);
  });
});

it("the list of a day goes to the owner first, and to each number once", () => {
  const office = { name: "Office", phone: "+39 000 000 0101" };
  const list = [
    office,
    { name: "You again", phone: "39-0000-0000-99" },
    { name: "Too short", phone: "123" },
    { name: "", phone: "390000000102" },
  ];
  const saved = { list, updated_at: "" };
  expect(listRecipients("390000000099", saved)).toEqual([
    { name: "You", phone: "390000000099" },
    { name: "Office", phone: "390000000101" },
    { name: "390000000102", phone: "390000000102" },
  ]);
  expect(listRecipients(null, undefined)).toEqual([]);
});

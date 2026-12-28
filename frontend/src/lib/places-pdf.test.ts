import { describe, expect, it } from "vitest";
import { readPdf } from "../../e2e/support/read-pdf.mjs";
import {
  PAGE_HEIGHT,
  paginate,
  placesPdf,
  type Block,
  type Part,
} from "@/lib/places-pdf";
import type { PlacesReport, ReportPlace } from "@/lib/places-report";

const place = (name: string, extra: Partial<ReportPlace> = {}) => ({
  name,
  checkOut: "10:00",
  checkIn: "30 Dec",
  isSameDay: false,
  guests: 2,
  remark: "",
  ...extra,
});
const places = (hotel: string, count: number) =>
  Array.from({ length: count }, (_, i) => place(`${hotel} ${i + 1}`));

const pagesOf = async (hotels: PlacesReport["hotels"]) => {
  const { name, kind, content } = placesPdf({ day: "2026-12-28", hotels });
  expect([name, kind]).toEqual(["Places 28 December 2026", "pdf"]);
  // The Blob of jsdom has no arrayBuffer().
  const url = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(content);
  });
  return readPdf(Buffer.from(url.split(",")[1], "base64"));
};

describe("the PDF", () => {
  it("keeps a name readable that has an emoji", async () => {
    const [page] = await pagesOf([
      { name: "Hotel 🌊 Mare", places: [place("Casa 🏠 Rosa")] },
    ]);
    expect(page.texts).toContain("Hotel Mare (1)");
    expect(page.texts).toContain("Casa Rosa");
  });

  it("has every place once, below the name of its hotel, on pages for a phone", async () => {
    const pages = await pagesOf([
      { name: "Hotel One", places: places("Suite", 8) },
      { name: "Hotel Two", places: places("Camera", 23) },
    ]);
    expect(pages.map(({ width, height }) => [width, height])).toEqual([
      [100, 178],
      [100, expect.closeTo(90.95, 0)],
    ]);
    const [first, second] = pages.map((page) => page.texts);
    expect(first.slice(0, 12)).toEqual([
      ...["Monday 28 December", "31 places  ·  2 hotels"],
      ...["Hotel One (8)", "Out", "In", "Guests"],
      ...["1", "Suite 1", "10:00", "30 Dec", "2"],
      "2",
    ]);
    expect(first).toContain("Hotel Two (23)");
    // The list goes on: the name of the hotel comes again.
    expect(second.slice(0, 4)).toEqual(["Hotel Two", "Out", "In", "Guests"]);
    const names = [...first, ...second].filter((text) =>
      /^(Suite|Camera) \d+$/.test(text)
    );
    expect(names).toEqual(
      [...places("Suite", 8), ...places("Camera", 23)].map((p) => p.name)
    );
  });

  it("counts the same-day check-ins, and shows what is not known", async () => {
    const [{ texts }] = await pagesOf([
      {
        name: "Hotel One",
        places: [
          place("Suite Uno", { checkIn: "15:00", isSameDay: true }),
          place("Suite Due", { checkOut: "", checkIn: "", guests: 0 }),
          place("Suite Tre", { remark: "No longer in Krossbooking" }),
        ],
      },
    ]);
    expect(texts).toContain("3 places  ·  1 hotel  ·  1 same-day");
    const from = texts.indexOf("Suite Uno");
    expect(texts.slice(from)).toEqual([
      ...["Suite Uno", "10:00", "15:00", "2"],
      ...["2", "Suite Due", "–", "–", "–"],
      ...["3", "Suite Tre", "No longer in Krossbooking"],
      ...["10:00", "30 Dec", "2"],
    ]);
  });

  it("is only as long as its places", async () => {
    const [page, ...others] = await pagesOf([
      { name: "Hotel One", places: places("Suite", 1) },
    ]);
    expect(others).toEqual([]);
    expect([page.width, page.height]).toEqual([100, expect.closeTo(37, 0)]);
  });

  it("writes a long name in several lines, and nothing is lost", async () => {
    const long = "Appartamento Panoramico con Terrazza e Giardino (interno 12)";
    const [{ texts, height }] = await pagesOf([
      { name: long, places: [place(long), place("Suite")] },
    ]);
    const all = texts.join(" ");
    expect(all).toContain(`${long} (2)`);
    expect(all).toContain(`1 ${long} 10:00 30 Dec 2`);
    expect(height).toBeGreaterThan(50);
  });
});

describe("paginate", () => {
  const block = (height: number): Block => ({ height, draw: () => {} });
  const heading = block(8);
  const headingAgain = block(8);
  const part = (rows: number): Part => ({
    heading,
    headingAgain,
    rows: Array.from({ length: rows }, () => block(7)),
  });

  it("keeps every row, inside the page, and no heading alone at the end", () => {
    for (let count = 1; count <= 60; count++) {
      const parts = [part(count), part(3), part(1)];
      const pages = paginate(parts, 18).map((page) => page.blocks);
      const rows = pages
        .flat()
        .map(({ block: b }) => b)
        .filter((b) => b !== heading && b !== headingAgain);
      expect(rows).toEqual(parts.flatMap((p) => p.rows));
      for (const blocks of pages) {
        const last = blocks[blocks.length - 1];
        expect([heading, headingAgain]).not.toContain(last.block);
        expect(last.y + last.block.height).toBeLessThanOrEqual(PAGE_HEIGHT);
        for (const [i, { y }] of blocks.entries())
          if (i > 0)
            expect(y).toBeGreaterThanOrEqual(
              blocks[i - 1].y + blocks[i - 1].block.height
            );
      }
      for (const [first] of pages.slice(1))
        expect([heading, headingAgain]).toContain(first.block);
    }
  });
});

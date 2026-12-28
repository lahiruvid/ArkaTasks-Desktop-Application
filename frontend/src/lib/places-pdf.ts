/**
 * The report "Places of the day" as a PDF for the phone. A page has the shape of a phone's screen,
 * so nobody has to zoom, and the last page ends with the last place.
 */

import { format } from "date-fns";
import { jsPDF } from "jspdf";
import { toPdfText } from "@/lib/pdf-text";
import type {
  PlacesReport,
  ReportHotel,
  ReportPlace,
} from "@/lib/places-report";
import type { NewFile } from "@/lib/save-files";
import { parseLocalDate } from "@/lib/utils";

// All lengths are in millimetres, only the letters are in points.
const PAGE_WIDTH = 100;
export const PAGE_HEIGHT = 178;
const EDGE = 4;

type Color = [red: number, green: number, blue: number];
const INK: Color = [15, 23, 42];
const GREY: Color = [71, 85, 105];
const WHITE: Color = [255, 255, 255];
const TEAL: Color = [15, 94, 89];
const PALE_TEAL: Color = [214, 236, 233];
/** The colours of Krossbooking and of a same-day check-in in the Schedule */
const KROSS: Color = [29, 92, 112];
const PALE_KROSS: Color = [211, 230, 234];
const RED: Color = [168, 58, 38];
const PALE_RED: Color = [251, 236, 230];
const LINE: Color = [215, 224, 230];

/** Where the columns are: the middle of "Out" and "In", the right end of the others. */
const COLUMN = { number: 7.4, name: 9.4, out: 63, in: 79.5, guests: 92.8 };
const NAME_WIDTH = 47;
const IN_WIDTH = 14.6;

type Letters = {
  size: number;
  bold?: boolean;
  color?: Color;
  align?: "left" | "center" | "right";
};

const HOTEL: Letters = { size: 11.5, bold: true, color: KROSS };
const COLUMN_TITLE: Letters = { size: 9, bold: true, color: KROSS };
const PLACE: Letters = { size: 11, bold: true };
const REMARK: Letters = { size: 9, color: GREY };

function setLetters(doc: jsPDF, { size, bold }: Letters) {
  doc.setFont("helvetica", bold ? "bold" : "normal");
  doc.setFontSize(size);
}

function write(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  letters: Letters
) {
  setLetters(doc, letters);
  doc.setTextColor(...(letters.color ?? INK));
  doc.text(text, x, y, { align: letters.align ?? "left" });
}

/** The text in lines that are not wider than `width`. */
function wrap(
  doc: jsPDF,
  text: string,
  width: number,
  letters: Letters
): string[] {
  setLetters(doc, letters);
  return doc.splitTextToSize(text, width) as string[];
}

/** The same letters, but smaller when the text is wider than its column. */
function fitting(
  doc: jsPDF,
  text: string,
  width: number,
  letters: Letters
): Letters {
  setLetters(doc, letters);
  const size = letters.size * Math.min(1, width / doc.getTextWidth(text));
  return { ...letters, size };
}

function fill(doc: jsPDF, y: number, height: number, color: Color) {
  doc.setFillColor(...color);
  doc.rect(0, y, PAGE_WIDTH, height, "F");
}

/** Something that stays together on one page. */
export type Block = {
  height: number;
  /** `y`: its upper end */
  draw: (doc: jsPDF, y: number) => void;
};

/** A hotel with its places. */
export type Part = {
  heading: Block;
  /** For a new page, when the places go on there */
  headingAgain: Block;
  rows: Block[];
};

export type Page = { blocks: { block: Block; y: number }[]; end: number };

const BETWEEN_PARTS = 2.2;

/**
 * Fills one page after the other. A heading is never alone at the end of a page. `start`: the
 * upper end of the first part on the first page.
 */
export function paginate(parts: Part[], start: number): Page[] {
  let page: Page = { blocks: [], end: start };
  const pages = [page];
  const makeRoom = (height: number) => {
    if (page.end + height <= PAGE_HEIGHT - EDGE) return false;
    page = { blocks: [], end: EDGE };
    pages.push(page);
    return true;
  };
  const put = (block: Block) => {
    page.blocks.push({ block, y: page.end });
    page.end += block.height;
  };
  for (const { heading, headingAgain, rows } of parts) {
    makeRoom(heading.height + (rows[0]?.height ?? 0));
    put(heading);
    for (const row of rows) {
      if (makeRoom(row.height)) put(headingAgain);
      put(row);
    }
    page.end += BETWEEN_PARTS;
  }
  return pages;
}

const HEADER_HEIGHT = 17.4;

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** "31 places · 3 hotels · 15 same-day" */
function summaryOf({ hotels }: PlacesReport): string {
  const places = hotels.flatMap((hotel) => hotel.places);
  const sameDay = places.filter((place) => place.isSameDay).length;
  return [
    plural(places.length, "place"),
    plural(hotels.length, "hotel"),
    ...(sameDay > 0 ? [`${sameDay} same-day`] : []),
  ].join("  ·  ");
}

function drawHeader(doc: jsPDF, report: PlacesReport) {
  const title = format(parseLocalDate(report.day), "EEEE d MMMM");
  fill(doc, 0, HEADER_HEIGHT, TEAL);
  write(doc, title, EDGE, 8.6, { size: 15, bold: true, color: WHITE });
  write(doc, summaryOf(report), EDGE, 14, { size: 10, color: PALE_TEAL });
}

/** The name of the hotel, with the titles of the columns. */
function headingBlock(ruler: jsPDF, title: string): Block {
  const lineHeight = 4.8;
  const lines = wrap(ruler, toPdfText(title), COLUMN.out - 5 - EDGE, HOTEL);
  const height = 7.6 + (lines.length - 1) * lineHeight;
  return {
    height,
    draw: (doc, y) => {
      fill(doc, y, height, PALE_KROSS);
      lines.forEach((line, i) =>
        write(doc, line, EDGE, y + 5.2 + i * lineHeight, HOTEL)
      );
      const titleY = y + 5.1;
      const middle: Letters = { ...COLUMN_TITLE, align: "center" };
      write(doc, "Out", COLUMN.out, titleY, middle);
      write(doc, "In", COLUMN.in, titleY, middle);
      write(doc, "Guests", PAGE_WIDTH - EDGE, titleY, {
        ...COLUMN_TITLE,
        align: "right",
      });
    },
  };
}

const NOT_KNOWN = "–";

function placeBlock(ruler: jsPDF, place: ReportPlace, number: number): Block {
  const { name, checkOut, checkIn, isSameDay, guests, remark } = place;
  const lineHeight = 4.4;
  const names = wrap(ruler, toPdfText(name), NAME_WIDTH, PLACE);
  const remarks = remark ? wrap(ruler, remark, NAME_WIDTH, REMARK) : [];
  const checkInText = checkIn || NOT_KNOWN;
  const checkInLetters = fitting(ruler, checkInText, IN_WIDTH, {
    size: 10.5,
    bold: isSameDay,
    color: isSameDay ? RED : GREY,
    align: "center",
  });
  const height = 6.85 + (names.length - 1 + remarks.length) * lineHeight;
  return {
    height,
    draw: (doc, y) => {
      if (isSameDay) fill(doc, y, height, PALE_RED);
      if (number > 1) {
        doc.setDrawColor(...LINE);
        doc.setLineWidth(0.2);
        doc.line(EDGE, y, PAGE_WIDTH - EDGE, y);
      }
      const baseline = y + 4.8;
      write(doc, String(number), COLUMN.number, baseline, {
        size: 9,
        color: GREY,
        align: "right",
      });
      names.forEach((line, i) =>
        write(doc, line, COLUMN.name, baseline + i * lineHeight, PLACE)
      );
      remarks.forEach((line, i) =>
        write(
          doc,
          line,
          COLUMN.name,
          baseline + (names.length + i) * lineHeight,
          REMARK
        )
      );
      write(doc, checkOut || NOT_KNOWN, COLUMN.out, baseline, {
        size: 10.5,
        color: checkOut ? INK : GREY,
        align: "center",
      });
      write(doc, checkInText, COLUMN.in, baseline, checkInLetters);
      write(doc, guests ? String(guests) : NOT_KNOWN, COLUMN.guests, baseline, {
        size: 11,
        bold: guests > 0,
        color: guests ? INK : GREY,
        align: "right",
      });
    },
  };
}

const partOf = (ruler: jsPDF, { name, places }: ReportHotel): Part => ({
  heading: headingBlock(ruler, `${name} (${places.length})`),
  headingAgain: headingBlock(ruler, name),
  rows: places.map((place, i) => placeBlock(ruler, place, i + 1)),
});

/** A page as high as its content. jsPDF turns a page that is wider than high, unless told. */
const sizeOf = ({ end }: Page, isLast: boolean) => {
  const height = isLast ? end - BETWEEN_PARTS + EDGE : PAGE_HEIGHT;
  return {
    format: [PAGE_WIDTH, height],
    orientation: height < PAGE_WIDTH ? "landscape" : "portrait",
  } as const;
};

export function placesPdf(report: PlacesReport): NewFile {
  // Only to measure texts: the size of a page is known after its content.
  const ruler = new jsPDF({ unit: "mm" });
  const pages = paginate(
    report.hotels.map((hotel) => partOf(ruler, hotel)),
    HEADER_HEIGHT + 1.2
  );
  const sizes = pages.map((page, i) => sizeOf(page, i === pages.length - 1));
  const doc = new jsPDF({
    unit: "mm",
    compress: true,
    format: [...sizes[0].format],
    orientation: sizes[0].orientation,
  });
  const name = `Places ${format(parseLocalDate(report.day), "d MMMM yyyy")}`;
  doc.setProperties({ title: name });
  drawHeader(doc, report);
  pages.forEach(({ blocks }, i) => {
    if (i > 0) doc.addPage([...sizes[i].format], sizes[i].orientation);
    for (const { block, y } of blocks) block.draw(doc, y);
  });
  return { name, kind: "pdf", content: doc.output("blob") };
}

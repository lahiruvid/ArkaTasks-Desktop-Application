// A hotel with real pages of Krossbooking, saved in src-tauri/fixtures with invented names.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(
  new URL("../../../frontend/package.json", import.meta.url),
);
const { JSDOM } = require("jsdom");

const HEADER =
  "ID;Check-out time;Room;Address;Next check-in;Guests next check-in;Beds type;Notes;Operator";

/** DD/MM/YYYY as milliseconds. */
const toTime = (date) => {
  const [day, month, year] = date.split("/").map(Number);
  return Date.UTC(year, month - 1, day);
};

const toDate = (time) =>
  new Date(time).toISOString().slice(0, 10).split("-").reverse().join("/");

/** The page with all of its dates moved, so that it is about `date`. */
function movedTo(date, page) {
  const day = /id="date"[^>]*value="([^"]+)"/.exec(page)[1];
  const moved = toTime(date) - toTime(day);
  return page.replace(/\b\d\d\/\d\d\/\d{4}\b/g, (found) =>
    toDate(toTime(found) + moved),
  );
}

/** What a label says to a person: the time, then the guests, then the nights. */
function readLabel(label) {
  if (!label) return null;
  const words = label.textContent.split(/\s+/);
  const [guests] = words.filter((word) => /^\d+$/.test(word));
  return {
    time: words.find((word) => /^\d\d:\d\d$/.test(word)) ?? null,
    guests: Number(guests),
  };
}

/**
 * The rooms that guests leave. It reads the page in another way than the app does
 * (krossbooking_page.rs), so that both do not make the same mistake.
 */
export function checkOutsOf(page) {
  const { document } = new JSDOM(page).window;
  return [...document.querySelectorAll("tr.rowdep")].map((row) => ({
    id: row.querySelector("td[id]").id.replace("manutenzione", ""),
    name: row.querySelector("b").textContent.trim(),
    leaving: readLabel(
      row.querySelector("span.label-danger .fa-sign-out")?.parentElement,
    ),
    arriving: readLabel(
      row.querySelector("span.label-success .fa-sign-in")?.parentElement,
    ),
  }));
}

/** Krossbooking's own count of the check-outs. */
export const totalOf = (page) => {
  const [, rooms, guests] =
    /Total departures<\/b>: (\d+) rooms \/ (\d+) guests/.exec(page);
  return { rooms: Number(rooms), guests: Number(guests) };
};

export const savedPage = (day, hotel) =>
  readFileSync(
    new URL(
      `../../src-tauri/fixtures/cleaning-page-${day}${hotel}.html`,
      import.meta.url,
    ),
    "utf8",
  );

/** Can take the place of `FakeHotel`. */
export class SavedHotel {
  trouble = { list: null, page: null };
  /** A saved page for each day (DD/MM/YYYY). */
  pages = new Map();

  page(date) {
    return movedTo(date, this.pages.get(date));
  }

  /** An address for each check-out, and nothing that the page has too. */
  list(date) {
    const rows = checkOutsOf(this.pages.get(date)).map(
      ({ id, name }) => `9${id};;${name};Via Esempio ${id};;;;;`,
    );
    return [HEADER, ...rows].join("\n");
  }
}

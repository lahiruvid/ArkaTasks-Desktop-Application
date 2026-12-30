/**
 * Reads Krossbooking's cleaning page, in the same way as the desktop app does
 * (desktop/src-tauri/src/krossbooking_page.rs). The page is a website and can change at any
 * time, so it counts only when its day, every room and its own number of departures are
 * understood. Rooms are read from classes, icons, numbers and dates, which are the same in
 * every language.
 */

import {
  attribute,
  type Element,
  find,
  hasClass,
  isFirstChild,
  ownTexts,
  parentOf,
  parse,
  textAfter,
  textOf,
  type Tree,
} from "./html.ts";

/** A room that guests leave on this day. */
export type Room = {
  /** Krossbooking's own number of the room. It never changes. */
  id: string;
  name: string;
  /** HH:mm. Null: Krossbooking shows none. */
  checkOut: string | null;
  /** The next guests come on the same day. */
  checkIn: { time: string | null; guests: number | null } | null;
  /** They come on a later day. */
  next: { date: string; guests: number | null } | null;
};

export type CleaningPage = {
  rooms: Room[];
  /** Something that does not fit although the rooms are right. For the developer. */
  note: string | null;
};

/** The page is there and this program does not understand it. The message is for the developer. */
export class UnknownPage extends Error {}

/** It has no rooms and no date: most of all the login page. */
export class OtherPage extends Error {}

/** About ten times a page of 100 rooms. */
export const MAX_BYTES = 3_000_000;

/** How the lines with the page's own counts start, in English and in Italian. */
const DEPARTURES = ["Total departures", "Totale partenze"];
const ARRIVALS = ["Total arrivals", "Totale arrivi"];
/** The little people in front of a number of guests. */
const PEOPLE = ["fa-user", "fa-male", "fa-child"];
const CLOCK = "fa-clock-o";

/** `day`: yyyy-MM-dd */
export function readCleaningPage(text: string, day: string): CleaningPage {
  const page = parse(text);
  const rows = find(page, "tr", (row) => hasClass(row, "roomrow"));
  const [date] = find(page, "input", (i) => attribute(i, "id") === "date");
  if (rows.length === 0 && !date) throw new OtherPage();
  const shown = readDate(date ? attribute(date, "value") ?? "" : "");
  if (!shown) throw new UnknownPage("it has no date");
  if (shown !== day) throw new UnknownPage("it shows another day");
  // Every room is there every day. Without this check a changed page would look like a day
  // without cleanings.
  if (rows.length === 0) throw new UnknownPage("it has no rooms");

  const departures = rows.filter((row) => hasClass(row, "rowdep"));
  const total = readTotal(page, DEPARTURES);
  if (total === null) throw new UnknownPage("it has no total of departures");
  if (total !== departures.length) {
    throw new UnknownPage(
      `it says ${total} check-outs and has ${departures.length}`,
    );
  }
  const arrivals = rows.filter((row) => hasClass(row, "rowarr")).length;
  const totalArrivals = readTotal(page, ARRIVALS);
  const notes = departures.flatMap(missingTimes);
  if (totalArrivals !== arrivals) {
    notes.push(
      `the page says ${
        totalArrivals ?? "no number of"
      } check-ins and has ${arrivals}`,
    );
  }
  return {
    rooms: departures.map((row) => readRoom(row, day)),
    note: [...new Set(notes)].join("; ") || null,
  };
}

const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" });

/** `25/12/2026`, in both languages, as yyyy-MM-dd */
function readDate(text: string): string | null {
  const [, day, month, year] = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(text.trim()) ??
    [];
  if (!day) return null;
  const iso = `${year}-${month}-${day}`;
  const time = Date.parse(`${iso}T00:00:00Z`);
  // 31/02 would become a day in March.
  return Number.isNaN(time) || isoDay.format(time) !== iso ? null : iso;
}

function readRoom(row: Element, day: string): Room {
  const name = readName(row);
  if (!name) throw new UnknownPage("a room has no name");
  const leaving = labels(row, "label-danger", "fa-sign-out");
  const arriving = labels(row, "label-success", "fa-sign-in");
  const upcoming = readUpcoming(row);
  const isArrival = hasClass(row, "rowarr");
  return {
    id: roomId(row),
    name,
    // The room is free when the last ones have left.
    checkOut: times(leaving).sort().at(-1) ?? null,
    checkIn: isArrival
      ? { time: times(arriving)[0] ?? null, guests: firstGuests(arriving) }
      : null,
    // The page names the first arrival after it was opened, whatever day it shows.
    next: !isArrival && upcoming && upcoming.date > day ? upcoming : null,
  };
}

/** The first text in bold. A remark such as "blocked" can come after it. */
function readName(row: Element): string | null {
  const [bold] = find(row, "td", isFirstChild).flatMap((td) => find(td, "b"));
  if (!bold) return null;
  const name = ownTexts(bold).find((text) => text.trim() !== "") ?? "";
  const plain = name.trim().split(/\s+/).join(" ");
  // deno-lint-ignore no-control-regex
  const isPlain = !/[\u0000-\u001f\u007f-\u009f]/.test(plain);
  return isPlain && [...plain].length <= 200 ? plain : null;
}

/** The number is in two places of the row. They must not contradict each other. */
function roomId(row: Element): string {
  const numberIn = (tagName: string, prefix: string) => {
    const [found] = find(
      row,
      tagName,
      (e) => !!attribute(e, "id")?.startsWith(prefix),
    );
    const number = found && attribute(found, "id")?.slice(prefix.length);
    return number && /^\d{1,20}$/.test(number) ? number : null;
  };
  const ofOperators = numberIn("select", "cod_user_");
  const ofMaintenance = numberIn("td", "manutenzione");
  if (ofOperators && ofMaintenance && ofOperators !== ofMaintenance) {
    throw new UnknownPage("a room has two numbers");
  }
  const id = ofOperators ?? ofMaintenance;
  if (!id) throw new UnknownPage("a room has no number");
  return id;
}

const icons = (element: Element, ...names: string[]) =>
  find(element, "i", (icon) => names.some((name) => hasClass(icon, name)));

/** The coloured labels of a row that have this icon. */
const labels = (row: Element, colour: string, icon: string) =>
  find(
    row,
    "span",
    (span) =>
      hasClass(span, "label") && hasClass(span, colour) &&
      icons(span, icon).length > 0,
  );

const readNumber = (text: string | undefined): number | null =>
  text && /^\d{1,3}$/.test(text) && Number(text) <= 255 ? Number(text) : null;

const addUp = (texts: (string | undefined)[]): number | null => {
  const numbers = texts.map(readNumber).filter((n) => n !== null);
  return numbers.length > 0 ? numbers.reduce((a, b) => a + b) : null;
};

/**
 * Most hotels have one number of guests, after the little person. Others count adults and
 * children apart: there the tooltip has all of them, as `2 Adults<br>1 Children<br>`.
 */
function readGuests(label: Element): number | null {
  const kinds = (attribute(label, "title") ?? "").split(/[<>\n]/);
  return addUp(kinds.map((kind) => kind.trim().split(/\s+/)[0])) ??
    addUp(icons(label, ...PEOPLE).map(textAfter));
}

const firstGuests = (all: Element[]): number | null =>
  all.map(readGuests).find((guests) => guests !== null) ?? null;

/** The time after the little clock, as HH:mm. */
function labelTime(label: Element): string | null {
  const [clock] = icons(label, CLOCK);
  const [, hour, minute] =
    /^(\d{1,2}):(\d\d)$/.exec(clock ? textAfter(clock) : "") ?? [];
  if (!hour || !minute || Number(hour) > 23 || Number(minute) > 59) return null;
  return `${hour.padStart(2, "0")}:${minute}`;
}

const times = (all: Element[]): string[] =>
  all.map(labelTime).filter((time) => time !== null);

/** A label that has a time which this program cannot read. */
function hasOtherTime(label: Element): boolean {
  const [clock] = icons(label, CLOCK);
  return (!!clock && textAfter(clock) !== "") ||
    /(^|\s)\d+[:.]\d+(\s|$)/.test(textOf(label));
}

function missingTimes(row: Element): string[] {
  const isMissing = (all: Element[]) =>
    times(all).length === 0 && (all.length === 0 || all.some(hasOtherTime));
  const notes = [];
  if (isMissing(labels(row, "label-danger", "fa-sign-out"))) {
    notes.push("a check-out time was not found");
  }
  if (
    hasClass(row, "rowarr") &&
    isMissing(labels(row, "label-success", "fa-sign-in"))
  ) notes.push("a check-in time was not found");
  return notes;
}

/** `<label>5 guests</label><br>Arrival: 27/12/2026` */
function readUpcoming(row: Element): Room["next"] {
  const [label] = find(
    row,
    "label",
    (l) => hasClass(l, "label-primary") && parentOf(l)?.tagName === "td",
  );
  const cell = label && parentOf(label);
  if (!cell) return null;
  const date = textOf(cell).split(/\s+/).map(readDate).findLast((d) => d);
  if (!date) return null;
  return { date, guests: readNumber(textOf(label).trim().split(/\s+/)[0]) };
}

/** The rooms in `Total departures: 4 rooms / 12 guests` or `Totale partenze: 3 camere / 7 ospiti` */
function readTotal(page: Tree, titles: string[]): number | null {
  const line = find(page, "p").map((p) => textOf(p).trim())
    .find((text) => titles.some((title) => text.startsWith(title)));
  const [, number] = /^[^:]*:\s*(\d{1,6})(\s|\/|$)/.exec(line ?? "") ?? [];
  return number === undefined ? null : Number(number);
}

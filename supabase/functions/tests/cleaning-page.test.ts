import {
  deepStrictEqual as assertEquals,
  ok,
  throws,
} from "node:assert/strict";
import {
  OtherPage,
  readCleaningPage,
  UnknownPage,
} from "../_shared/cleaning-page.ts";

/** Real pages of Krossbooking with invented names. The desktop app is tested with them too. */
const FOLDER = new URL(
  "../../../desktop/src-tauri/fixtures/",
  import.meta.url,
);
const open = (name: string) =>
  Deno.readTextFileSync(new URL(`cleaning-page-${name}.html`, FOLDER));

const PAGE = open("2026-12-25");
const read = (text: string) => readCleaningPage(text, "2026-12-25");
const room = (text: string, id: string) =>
  read(text).rooms.find((r) => r.id === id);

function changed(old: string, now: string): string {
  ok(PAGE.includes(old), old);
  return PAGE.replace(old, now);
}

Deno.test("reads the real page in both languages", () => {
  for (const text of [PAGE, open("2026-12-25-it")]) {
    const { rooms, note } = read(text);
    assertEquals(rooms.map((r) => [r.id, r.name]), [
      ["13", "Casa Canova"],
      ["25", "Casa Olivo"],
      ["34", "Camera Blu 2A"],
      ["36", "Camera Blu 4A"],
    ]);
    assertEquals(rooms[1].checkIn, { time: "15:00", guests: 4 });
    assertEquals([rooms[0].checkIn, rooms[0].checkOut], [null, null]);
    assertEquals(note, null);
  }
});

Deno.test("reads a hotel that counts adults and children apart", () => {
  const { rooms } = readCleaningPage(open("2026-12-27-adults"), "2026-12-27");
  assertEquals(rooms.map((r) => [r.name, r.checkOut]), [
    ["#4 Tigli", "10:00"],
    ["Casa Bosco 29", "09:00"],
    ["Casa Menta", "10:00"],
  ]);
});

Deno.test("every saved page is understood completely", () => {
  const files = [...Deno.readDirSync(FOLDER)].map((f) => f.name)
    .filter((name) => name.startsWith("cleaning-page-"));
  ok(files.length > 10);
  for (const file of files) {
    const text = Deno.readTextFileSync(new URL(file, FOLDER));
    const { rooms, note } = readCleaningPage(text, file.slice(14, 24));
    assertEquals(note, null, file);
    ok(rooms.every((r) => !r.checkIn || r.checkIn.guests), file);
    assertEquals(new Set(rooms.map((r) => r.id)).size, rooms.length, file);
  }
});

Deno.test("the next guests: only on a later day than the page", () => {
  const next = (date: string) =>
    room(PAGE.replaceAll("Arrival: 23/12/2026", `Arrival: ${date}`), "13")
      ?.next;
  // This page was opened on the 23rd, and says who came on that day.
  assertEquals(next("23/12/2026"), null);
  assertEquals(next("25/12/2026"), null);
  assertEquals(next("27/12/2026"), { date: "2026-12-27", guests: 6 });
  assertEquals(next("31/02/2027"), null);
});

Deno.test("times in all their forms", () => {
  const label = '<i class="fa fa-sign-out"></i> Departure';
  const at = (time: string, clock = "fa-clock-o") =>
    changed(label, `${label} - <i class="fa ${clock}"></i>  ${time} `);
  const checkOut = (text: string) => room(text, "13")?.checkOut;
  assertEquals(checkOut(at("10:30")), "10:30");
  assertEquals(checkOut(at("9:30")), "09:30");
  assertEquals(checkOut(at("25:00")), null);
  // A time that is there and cannot be read: the rooms count, and the developer is told.
  for (const text of [at("soon"), at("<b>10:30</b>"), at("10:30", "fa-new")]) {
    assertEquals(read(text).note, "a check-out time was not found");
  }
  assertEquals(read(at("")).note, null);
});

Deno.test("a remark under the name is not part of it", () => {
  const name = /^\s*Casa Canova\s*$/m;
  const remark = 'Casa Canova<br><i class="fa fa-lock"></i> Bloccata';
  assertEquals(room(PAGE.replace(name, remark), "13")?.name, "Casa Canova");
});

Deno.test("a page that is not understood does not count", () => {
  const refused: [string, string][] = [
    [changed('value="25/12/2026"', 'value="24/12/2026"'), "another day"],
    [changed('value="25/12/2026"', 'value="soon"'), "no date"],
    [PAGE.replaceAll("roomrow", "room-row"), "no rooms"],
    [changed("Total departures", "Total checkouts"), "no total"],
    [changed("4 rooms / 12 guests", "many"), "no total"],
    [changed("4 rooms / 12 guests", "5 rooms / 12 guests"), "says 5"],
    [changed("roomrow  rowdep", "roomrow  rowper"), "has 3"],
    [PAGE.replaceAll("rowdep", "row-departure"), "has 0"],
    [PAGE.replaceAll("<b>", "<strong>"), "a room has no name"],
    [
      PAGE.replaceAll("manutenzione", "x").replaceAll("cod_user_", "y"),
      "no number",
    ],
  ];
  for (const [text, reason] of refused) {
    throws(
      () => read(text),
      (e) => e instanceof UnknownPage && e.message.includes(reason),
      reason,
    );
  }
  for (const text of ["", "<h1>Login</h1>", '{"error": 1}']) {
    throws(() => read(text), OtherPage);
  }
});

Deno.test("another number of check-ins is told to the developer", () => {
  assertEquals(
    read(changed("roomrow  rowarr", "roomrow  rowper")).note,
    "the page says 5 check-ins and has 4",
  );
  assertEquals(
    read(changed("Total arrivals", "Total check-ins")).note,
    "the page says no number of check-ins and has 5",
  );
});

Deno.test("a page that ends too early never looks like a good one", () => {
  const good = JSON.stringify(read(PAGE).rooms);
  for (let end = 0; end < PAGE.length; end += 499) {
    let rooms;
    try {
      ({ rooms } = read(PAGE.slice(0, end)));
    } catch {
      continue;
    }
    assertEquals(JSON.stringify(rooms), good, `until ${end}`);
  }
});

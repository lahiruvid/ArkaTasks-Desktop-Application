// One hotel of the fake Krossbooking: its cleaning list (CSV) and its cleaning page, for any day.
// Days are written as Krossbooking asks for them: DD/MM/YYYY.

/** Krossbooking writes in the language that was chosen in its window. */
const LANGUAGES = {
  en: {
    header:
      "ID;Check-out time;Room;Address;Next check-in;Guests next check-in;Beds type;Notes;Operator",
    departure: "Departure",
    arrival: "Arrival",
    arrivals: (rooms, guests) =>
      `<b>Total arrivals</b>: ${rooms} rooms / ${guests} guests`,
    departures: (rooms, guests) =>
      `<b>Total departures</b>: ${rooms} rooms / ${guests} guests`,
  },
  it: {
    header:
      "ID;Ora Checkout;Camera;Indirizzo;Prossimo Checkin;Ospiti Pros. IN;Tipologia Letti;Note;Operatore",
    departure: "Partenza",
    arrival: "Arrivo",
    arrivals: (rooms, guests) =>
      `<b>Totale arrivi</b>: ${rooms} camere / ${guests} ospiti`,
    departures: (rooms, guests) =>
      `<b>Totale partenze</b>: ${rooms} camere / ${guests} ospiti`,
  },
};

/** So many guests leave every room. How many arrive is in the list. */
const GUESTS_LEAVING = 3;

/** Always on the page, and never left: the real page has every room of the hotel. */
const EMPTY_ROOM = "Suite Ferma";

const roomKey = (name) => name.trim().toLowerCase().replace(/\s+/g, " ");

const countGuests = (stays) =>
  stays.reduce((total, { guests }) => total + guests, 0);

/** A hotel that a test fills with rooms. */
export class FakeHotel {
  /** Rows of the list by day. */
  rows = new Map();
  /** Rooms by day where guests only arrive. */
  arrivalsOnly = new Map();
  /** Rooms by day that guests leave and that are missing in the list. */
  onPageOnly = new Map();
  /** When guests leave, by room, for the rooms where Krossbooking knows it. */
  leavingAt = new Map();
  /** Added to the page's own numbers, to make them wrong. */
  wrongBy = { departures: 0, arrivals: 0, guests: 0 };
  /** What goes wrong with the list or the page: "down", "hangs" or "maintenance". */
  trouble = { list: null, page: null };

  /** The classes of the little icons. A test changes them as Krossbooking could one day. */
  icons = { guest: "fa-user", clock: "fa-clock-o" };

  /** `countsAdults`: some hotels count adults and children apart. */
  constructor({ language = "en", countsAdults = false } = {}) {
    this.language = language;
    this.countsAdults = countsAdults;
  }

  list(date) {
    const { header } = LANGUAGES[this.language];
    return [header, ...(this.rows.get(date) ?? [])].join("\n");
  }

  page(date) {
    const rooms = this.#rooms(date);
    const words = LANGUAGES[this.language];
    const leaving = rooms.flatMap(({ departure }) => departure ?? []);
    const arriving = rooms.flatMap(({ arrival }) => arrival ?? []);
    return `<input type="text" id="date" value="${date}">
      <table>${rooms.map((room) => this.#row(room, words)).join("")}</table>
      <p>${words.arrivals(arriving.length + this.wrongBy.arrivals, countGuests(arriving))} </p>
      <p>${words.departures(leaving.length + this.wrongBy.departures, countGuests(leaving) + this.wrongBy.guests)} </p>`;
  }

  /** The rooms of a day, with who leaves and who arrives. */
  #rooms(date) {
    const iso = date.split("/").reverse().join("-");
    const departureOf = (name) => ({
      time: this.leavingAt.get(name),
      guests: GUESTS_LEAVING,
    });
    const rooms = (this.rows.get(date) ?? []).map((row) => {
      const [, , name, , checkIn, guests] = row.split(";");
      const [day, time] = checkIn.split(" ");
      const isLeft = !this.arrivalsOnly.get(date)?.includes(name);
      return {
        name,
        departure: isLeft ? departureOf(name) : null,
        arrival: day === iso ? { time, guests: Number(guests) } : null,
      };
    });
    for (const name of this.onPageOnly.get(date) ?? [])
      rooms.push({ name, departure: departureOf(name), arrival: null });
    rooms.push({ name: EMPTY_ROOM, departure: null, arrival: null });
    return rooms;
  }

  /** The markup of the real page (see src-tauri/fixtures), with only what the app reads. */
  #row({ name, departure, arrival }, words) {
    // The same number every day, as in the real page.
    const id = Buffer.from(roomKey(name)).reduce(
      (n, b) => (n * 31 + b) % 1e9,
      7,
    );
    const classes = [departure && "rowdep", arrival && "rowarr"];
    return `<tr class="roomrow ${classes.filter(Boolean).join(" ") || "rowemp"}">
      <td><b> ${name} </b></td>
      <td>${this.#label("danger", "sign-out", words.departure, departure)}
        ${this.#label("success", "sign-in", words.arrival, arrival)}</td>
      <td id="manutenzione${id}"></td></tr>`;
  }

  #label(colour, icon, word, stay) {
    if (!stay) return "";
    const { time, guests } = stay;
    const [tooltip, people] = this.countsAdults
      ? this.#adultsAndChildren(guests)
      : ["", `<i class="fa ${this.icons.guest}"></i> ${guests}`];
    return `<span ${tooltip} class="label label-${colour}"><i class="fa fa-${icon}"></i> ${word}
      ${time ? `- <i class="fa ${this.icons.clock}"></i> ${time}` : ""}
      ${people} <i class="fa fa-moon-o"></i> 2</span>`;
  }

  /** One of the guests is a child, except when somebody comes alone. */
  #adultsAndChildren(guests) {
    const children = guests > 1 ? 1 : 0;
    const adults = guests - children;
    return children
      ? [
          `title="${adults} Adults<br>\n${children} Children<br>\n"`,
          `<i class="fa fa-male"></i> ${adults} <i class="fa fa-child"></i> ${children}`,
        ]
      : [
          `title="${adults} Adults<br>\n"`,
          `<i class="fa fa-male"></i> ${adults}`,
        ];
  }
}

// A small Krossbooking website: a login page, an admin page, the cleaning list and
// the cleaning page. The "owner" types the password into the login page when the test says so.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const HEADER =
  "ID;Check-out time;Room;Address;Next check-in;Guests next check-in;Beds type;Notes;Operator";

/** The owner at the keyboard: waits for `letIn`, then sends the form. */
const loginPage = `<!DOCTYPE html><html><body>
<h1>Krossbooking login</h1>
<form method="post" action="/login"><input name="password" type="password"></form>
<script>
  setInterval(async () => {
    const reply = await fetch("/e2e/typed-password", { cache: "no-store" });
    if (reply.status !== 200) return;
    document.querySelector("input").value = await reply.text();
    document.querySelector("form").submit();
  }, 200);
</script></body></html>`;

/** Tries the app's commands from Krossbooking's page and reports what was allowed. */
const adminPage = `<!DOCTYPE html><html><body><h1>Admin</h1>
<script>
  (async () => {
    const allowed = [];
    for (const [command, args] of [
      ["kb_sync", { accountId: "first", today: "2026-01-01" }],
      ["connection_get", {}],
      ["open_sign_in", { url: "https://example.com" }],
      ["plugin:event|emit", { event: "auth-callback" }],
    ]) {
      try {
        await window.__TAURI_INTERNALS__.invoke(command, args);
        allowed.push(command);
      } catch {}
    }
    await fetch("/e2e/allowed", { method: "POST", body: JSON.stringify(allowed) });
  })();
</script></body></html>`;

const roomKey = (name) => name.trim().toLowerCase().replace(/\s+/g, " ");

/** The markup of the real page (see src-tauri/fixtures), with only what the app reads. */
function roomRow({ id, name, leaves, arrival }) {
  const classes = [leaves && "rowdep", arrival && "rowarr"].filter(Boolean);
  const departure = `<span class="label label-danger"><i class="fa fa-sign-out"></i> Departure
    <i class="fa fa-user"></i> 2 <i class="fa fa-moon-o"></i> 3</span>`;
  const next = `<span class="label label-success"><i class="fa fa-sign-in"></i> Arrival -
    ${arrival?.time ? `<i class="fa fa-clock-o"></i> ${arrival.time}` : ""}</span>`;
  return `<tr class="roomrow ${classes.join(" ")}">
    <td><b> ${name} </b></td>
    <td>${leaves ? departure : ""}${arrival ? next : ""}</td>
    <td id="manutenzione${id}"></td>
    <td><select id="cod_user_${id}"><option value=""></option>
      <option value="ONE" selected>${OPERATOR}</option></select></td></tr>`;
}

export const OPERATOR = "Operator One";

export class FakeKrossbooking {
  constructor(password) {
    this.password = password;
    this.sessions = new Set();
    this.ownerIsTyping = false;
    this.down = false;
    /** Rows by day as Krossbooking asks for it: DD/MM/YYYY. */
    this.rows = new Map();
    /** Rooms by day where guests only arrive. */
    this.arrivalsOnly = new Map();
    /** Added to the page's own number of departures, to make it wrong. */
    this.wrongBy = 0;
    this.requests = [];
    this.pageRequests = [];
    /** What the page could do in the app, once per admin page. */
    this.allowed = [];
  }

  async start() {
    this.server = createServer((request, response) =>
      this.#answer(request, response),
    );
    await new Promise((done) => this.server.listen(0, "127.0.0.1", done));
    this.url = `http://127.0.0.1:${this.server.address().port}`;
  }

  stop() {
    this.server.close();
    this.server.closeAllConnections();
  }

  #cleaningPage(date) {
    const iso = date.split("/").reverse().join("-");
    const rooms = (this.rows.get(date) ?? []).map((row) => {
      const [, , name, , checkIn] = row.split(";");
      const [day, time] = checkIn.split(" ");
      return {
        // The same number every day, as in the real page.
        id: Buffer.from(roomKey(name)).reduce((n, b) => (n * 31 + b) % 1e9, 7),
        name,
        leaves: !this.arrivalsOnly.get(date)?.includes(name),
        arrival: day === iso ? { time } : null,
      };
    });
    const leaving = rooms.filter((room) => room.leaves).length;
    return `<input type="text" id="date" value="${date}">
      <table>${rooms.map(roomRow).join("")}</table>
      <p><b>Total departures</b>: ${leaving + this.wrongBy} rooms / ${leaving * 2} guests </p>`;
  }

  async #answer(request, response) {
    let body = "";
    for await (const chunk of request) body += chunk;
    const url = new URL(request.url, this.url);
    const session = /session=([\w-]+)/.exec(request.headers.cookie ?? "")?.[1];
    const loggedIn = this.sessions.has(session);
    const send = (status, text, headers = {}) =>
      response
        .writeHead(status, { "content-type": "text/html", ...headers })
        .end(text);

    switch (url.pathname) {
      case "/e2e/typed-password":
        return this.ownerIsTyping
          ? send(200, this.password, { "cache-control": "no-store" })
          : send(204, "");
      case "/e2e/allowed":
        this.allowed.push(JSON.parse(body));
        return send(204, "");
      case "/login": {
        if (new URLSearchParams(body).get("password") !== this.password)
          return send(302, "", { location: "/" });
        const id = randomUUID();
        this.sessions.add(id);
        return send(302, "", {
          location: "/admin/",
          "set-cookie": `session=${id}; Path=/; HttpOnly; Max-Age=86400`,
        });
      }
      case "/admin/pulizia/download-csv": {
        this.requests.push(url.search);
        if (this.down) return send(503, "");
        if (!loggedIn) return send(302, "", { location: "/" });
        // The app closes the window after the last list: let the page report first.
        while (this.allowed.length === 0)
          await new Promise((done) => setTimeout(done, 50));
        const rows = this.rows.get(url.searchParams.get("data")) ?? [];
        return send(200, [HEADER, ...rows].join("\n"), {
          "content-type": "text/csv",
        });
      }
      case "/admin/pulizia":
        this.pageRequests.push(url.search);
        if (this.down) return send(503, "");
        if (!loggedIn) return send(302, "", { location: "/" });
        return send(200, this.#cleaningPage(url.searchParams.get("data")));
      default:
        return send(200, loggedIn ? adminPage : loginPage);
    }
  }
}

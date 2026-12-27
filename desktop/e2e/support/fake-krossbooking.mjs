// A small Krossbooking website: a login page, an admin page, the cleaning list and the cleaning
// page. The "owner" types the password into the login page when the test says so.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { FakeHotel } from "./fake-hotel.mjs";

/**
 * The owner at the keyboard: waits until he types, then sends the form. As on the real page a
 * script makes the form, so the text of the page has no field for a password.
 */
const loginPage = `<!doctype html><html><body>
<h1>Krossbooking login</h1>
<script>
  const form = document.createElement("form");
  Object.assign(form, { method: "post", action: "/login" });
  const password = document.createElement("input");
  Object.assign(password, { name: "password", type: "password" });
  form.append(password);
  document.body.append(form);
  setInterval(async () => {
    const reply = await fetch("/e2e/typed-password", { cache: "no-store" });
    if (reply.status !== 200) return;
    password.value = await reply.text();
    form.submit();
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

export const MAINTENANCE = "<html><body>We will be back soon.</body></html>";

/** The login page asks this often what the owner types. A busy computer can be slower. */
const LOGIN_PAGE_IS_GONE_AFTER = 3000;

export class FakeKrossbooking {
  constructor(password) {
    this.password = password;
    /** The hotel of the next login. */
    this.hotel = new FakeHotel();
    /** Who is logged in: the hotel of each login, in the order of the logins. */
    this.sessions = new Map();
    /** What the owner types now. Nothing: he is not at the keyboard. */
    this.typed = null;
    this.wrongPasswords = 0;
    /** The whole website has a problem. */
    this.down = false;
    /** What the app asked for with every request. */
    this.askedLanguages = new Set();
    this.requests = [];
    this.pageRequests = [];
    /** What the page could do in the app, once per admin page. */
    this.allowed = [];
    this.loginPageSeen = 0;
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

  /** The owner logs in with the right password, and stays away from the keyboard after it. */
  async whileOwnerLogsIn(run) {
    this.typed = this.password;
    try {
      await run();
    } finally {
      this.typed = null;
    }
  }

  /** True while the login page is on the screen. */
  get isLoginPageOpen() {
    return Date.now() - this.loginPageSeen < LOGIN_PAGE_IS_GONE_AFTER;
  }

  #login(password) {
    if (password !== this.password) {
      this.wrongPasswords += 1;
      return {};
    }
    const id = randomUUID();
    this.sessions.set(id, this.hotel);
    return { "set-cookie": `session=${id}; Path=/; HttpOnly; Max-Age=86400` };
  }

  async #answer(request, response) {
    let body = "";
    for await (const chunk of request) body += chunk;
    const url = new URL(request.url, this.url);
    const session = /session=([\w-]+)/.exec(request.headers.cookie ?? "")?.[1];
    const hotel = this.sessions.get(session);
    const send = (status, text, headers = {}) =>
      response
        .writeHead(status, { "content-type": "text/html", ...headers })
        .end(text);
    const sendFor = (part, type, text) => {
      this.askedLanguages.add(request.headers["accept-language"]);
      if (this.down) return send(503, "");
      if (!hotel) return send(302, "", { location: "/" });
      switch (hotel.trouble[part]) {
        case "down":
          return send(503, "");
        case "maintenance":
          return send(200, MAINTENANCE);
        case "hangs":
          return undefined; // the app must give up by itself
        default:
          return send(200, text(url.searchParams.get("data")), {
            "content-type": type,
          });
      }
    };

    switch (url.pathname) {
      case "/e2e/typed-password":
        this.loginPageSeen = Date.now();
        return this.typed
          ? send(200, this.typed, { "cache-control": "no-store" })
          : send(204, "");
      case "/e2e/allowed":
        this.allowed.push(JSON.parse(body));
        return send(204, "");
      case "/login": {
        const cookie = this.#login(new URLSearchParams(body).get("password"));
        const location = cookie["set-cookie"] ? "/admin/" : "/";
        return send(302, "", { location, ...cookie });
      }
      case "/admin/pulizia/download-csv":
        this.requests.push(url.search);
        // The app closes the window after the last list: let the page report first.
        while (hotel && !this.down && this.allowed.length === 0)
          await new Promise((done) => setTimeout(done, 50));
        return sendFor("list", "text/csv", (date) => hotel.list(date));
      case "/admin/pulizia":
        this.pageRequests.push(url.search);
        return sendFor("page", "text/html", (date) => hotel.page(date));
      default:
        return send(200, hotel ? adminPage : loginPage);
    }
  }
}

// A made-up Krossbooking server on 127.0.0.1. Only the login fields and the "wrong login"
// answer copy the real one. The places call is invented (see FakeServerPlaces in
// src/krossbooking.rs), so these tests prove the app's own steps, not Krossbooking's API.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

export class FakeKrossbooking {
  /** hotel_id/username -> password */
  logins = new Map();
  /** hotel_id -> places */
  places = new Map();
  down = false;
  requests = [];
  #sessions = new Map();

  constructor() {
    this.server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        this.requests.push({ path: req.url, agent: req.headers["user-agent"] });
        const [status, json] = this.#answer(req, body);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(json));
      });
    });
  }

  async start() {
    await new Promise((done) => this.server.listen(0, "127.0.0.1", done));
    this.url = `http://127.0.0.1:${this.server.address().port}/`;
  }

  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  /** The next call with an old session gets a 401. */
  endSessions() {
    this.#sessions.clear();
  }

  #answer(req, body) {
    if (this.down) return [503, { error: "down" }];
    if (req.url === "/api/v6/auth/login") {
      const { hotel_id, username, password } = JSON.parse(body);
      if (this.logins.get(`${hotel_id}/${username}`) !== password)
        return [404, { error_code: 5, error_message: "Authentication failed" }];
      const token = randomUUID();
      this.#sessions.set(token, hotel_id);
      return [200, { token }];
    }
    if (req.url === "/api/v6/places") {
      const hotel = this.#sessions.get(
        req.headers.authorization?.replace("Bearer ", ""),
      );
      return hotel
        ? [200, { places: this.places.get(hotel) ?? [] }]
        : [401, { error: "session over" }];
    }
    return [404, { error: "not found" }];
  }
}

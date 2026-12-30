/** Krossbooking with one hotel. It answers like the real one. Its pages are real ones with
 * invented names. */

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Reply, Request } from "./web";

const PAGE = readFileSync(
  new URL(
    "../../desktop/src-tauri/fixtures/cleaning-page-2026-12-25.html",
    import.meta.url
  ),
  "utf8"
);
/** Guests leave this place on every day, and nobody arrives. It is the first one on the page. */
export const PLACE = "Casa Canova";
const ITS_ROW = '<tr  class="roomrow  rowdep">';
const ITS_LABEL =
  '<span  class="label label-danger"><i class="fa fa-sign-out"></i> Departure';

/** The page with a check-in at this time for `PLACE`, as Krossbooking writes it. */
const withCheckIn = (page: string, time: string): string =>
  page
    .replace(ITS_ROW, '<tr  class="roomrow  rowdep rowarr">')
    .replace(
      ITS_LABEL,
      `${ITS_LABEL.replace("danger", "success").replace("out", "in").replace("Departure", "Arrival")} -
        <i class="fa fa-clock-o"></i> ${time} <i class="fa fa-user"></i> 3</span> ${ITS_LABEL}`
    )
    .replace("5 rooms / 18 guests", "6 rooms / 21 guests");

export class FakeKrossbooking {
  password = "first Passw0rd!";
  /** The check-in of `PLACE` on a day (DD/MM/YYYY) */
  checkIns = new Map<string, string>();
  /** Its firewall refuses everybody. */
  isClosed = false;
  /** The password is right, but not enough. */
  wantsCode = false;
  logins = 0;
  pages: string[] = [];
  readonly #sessions = new Set<string>();

  /** Everybody has to log in again. */
  endSessions(): void {
    this.#sessions.clear();
  }

  answer({ method, url, headers, body }: Request): Reply {
    if (this.isClosed)
      return { status: 403, body: "Sorry, you have been blocked" };
    if (url.pathname === "/api/v6/auth/login" && method === "POST") {
      this.logins += 1;
      const { hotel_id, username, password } = JSON.parse(
        body.toString()
      ) as Record<string, string>;
      if (
        hotel_id !== "demo-hotel" ||
        username !== "mario" ||
        password !== this.password
      )
        return {
          status: 404,
          headers: { "Content-Type": "application/json" },
          body: '{"error_code":5,"error_message":"Authentication failed"}',
        };
      if (this.wantsCode)
        return {
          status: 200,
          headers: { "Content-Type": "application/json" },
          body: '{"data":{"2fa":true,"devices":[{"2fa_type":"email","2fa_device":"m***@example.com"}]}}',
        };
      const session = randomUUID();
      this.#sessions.add(session);
      return {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Set-Cookie": [
            `kb_session=${session}; Path=/; HttpOnly; Secure`,
            "lang=en; Path=/",
          ],
        },
        body: JSON.stringify({
          data: {
            username,
            name: "Mario",
            properties: [{ id_property: 1, name: "Hotel Demo" }],
            current_id_property: 1,
            sec: "not-used",
            force: { password: false, tfa: false },
            hotel_id,
          },
        }),
      };
    }
    const [, session = ""] =
      /kb_session=([\w-]+)/.exec(headers.cookie ?? "") ?? [];
    if (url.pathname !== "/admin/pulizia" || !this.#sessions.has(session))
      return {
        status: 301,
        headers: {
          Location: `https://${url.host}/login?redirect=${encodeURIComponent(url.pathname)}`,
        },
      };
    const day = url.searchParams.get("data") ?? "";
    this.pages.push(day);
    const page = PAGE.replace('value="25/12/2026"', `value="${day}"`);
    const time = this.checkIns.get(day);
    return { status: 200, body: time ? withCheckIn(page, time) : page };
  }
}

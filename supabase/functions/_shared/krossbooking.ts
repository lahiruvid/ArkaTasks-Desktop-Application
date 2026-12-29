/**
 * Reads Krossbooking's cleaning page like the owner's browser does: one login, then the page.
 * The login is kept (`session`), so that not every check has to log in again.
 *
 * Errors carry a status or a path at most. Never a password, a cookie or a text of a page.
 */

import {
  type CleaningPage,
  MAX_BYTES,
  OtherPage,
  readCleaningPage,
  UnknownPage,
} from "./cleaning-page.ts";
import { isWrongLogin, LOGIN_PATH, loginFields } from "./krossbooking-login.ts";

export type Problem =
  /** The username or the password is wrong. */
  | "login"
  /** Krossbooking's firewall refuses this server. Nothing here tries to get around that. */
  | "blocked"
  | "no-answer"
  /** It answered something that this program does not know. */
  | "changed";

export class KrossbookingError extends Error {
  constructor(readonly problem: Problem, detail: string) {
    super(detail);
  }
}

export type Login = { hotelId: string; username: string; password: string };

const TIMEOUT = 15_000;

/**
 * The first part of a Krossbooking address, from the ID alone or from a whole address. It
 * decides which website gets the password, so nothing but letters, digits and dashes gets
 * through.
 */
export function readHotelId(text: string): string | null {
  const [host = ""] = text.trim().toLowerCase().replace(/^https:\/\//, "")
    .split("/");
  const id = host.replace(/\.krossbooking\.com$/, "");
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(id) ? id : null;
}

/** The request of the cleaning page itself: all rooms and all operators of one day. */
export function pagePath(day: string, now = Date.now()): string {
  const query = new URLSearchParams({
    data: day.split("-").reverse().join("/"),
    cod_user: "",
    arr: "0",
    id_rooms: "",
    dep: "1",
    per: "0",
    emp: "0",
    // As the page sends it, so that no old copy answers.
    time: String(now),
  });
  return `/admin/pulizia?${query}`;
}

type Answer = { status: number; location: string | null; text: string };

const onlyNames = (names: string[]): string =>
  names.filter((name) => /^[\w-]{1,40}$/.test(name)).slice(0, 12).join(" ") ||
  "none";

/** The names in a JSON object. The error number of Krossbooking is no secret either. */
function namesIn(text: string): string {
  try {
    const answer = JSON.parse(text) as Record<string, unknown>;
    const { error_code } = answer;
    const number = Number.isInteger(error_code) ? ` (${error_code})` : "";
    return onlyNames(Object.keys(answer)) + number;
  } catch {
    return "no JSON";
  }
}

/** The cookies of one login at one hotel. */
class Cookies {
  readonly #all: Map<string, string>;

  constructor(saved: string | null) {
    this.#all = new Map(
      saved ? JSON.parse(saved) as [string, string][] : [],
    );
  }

  remember(setCookies: string[]) {
    for (const line of setCookies) {
      const [pair = "", ...attributes] = line.split(";").map((s) => s.trim());
      const [, name, value] = /^([^=\s]+)=(.*)$/.exec(pair) ?? [];
      if (name === undefined || value === undefined) continue;
      const of = (attribute: string) =>
        attributes.find((a) => a.toLowerCase().startsWith(`${attribute}=`))
          ?.slice(attribute.length + 1);
      const age = of("max-age");
      const isGone = age !== undefined
        ? Number(age) <= 0
        : Date.parse(of("expires") ?? "") <= Date.now();
      if (isGone) this.#all.delete(name);
      else this.#all.set(name, value);
    }
  }

  get names(): string {
    return onlyNames([...this.#all.keys()]);
  }

  get header(): string {
    return [...this.#all].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  toString(): string {
    return JSON.stringify([...this.#all]);
  }
}

async function readText(response: Response): Promise<string> {
  const decoder = new TextDecoder();
  let [text, size] = ["", 0];
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > MAX_BYTES) {
      throw new KrossbookingError("changed", "the answer is too big");
    }
    text += decoder.decode(part, { stream: true });
  }
  return text + decoder.decode();
}

/** One visit to one hotel. */
export class Krossbooking {
  readonly #login: Login;
  readonly #cookies: Cookies;
  #isLoggedIn: boolean;
  /** Only one login for each visit: more could lock the account. */
  #hasTriedLogin = false;
  /** What the answer to the login had, for the developer: names only. */
  #loginGave = "";

  /** `session`: what `session` gave at the end of an earlier visit. */
  constructor(login: Login, session: string | null) {
    this.#login = login;
    this.#cookies = new Cookies(session);
    this.#isLoggedIn = session !== null;
  }

  get session(): string {
    return this.#cookies.toString();
  }

  async readDay(day: string): Promise<CleaningPage> {
    if (this.#isLoggedIn) {
      const page = await this.#openPage(day);
      if (page) return page;
    }
    // There is no session, or it is over.
    await this.#logIn();
    const page = await this.#openPage(day);
    if (page) return page;
    throw new KrossbookingError(
      "changed",
      `the login worked, but the cleaning page did not open (${this.#loginGave})`,
    );
  }

  /** Null: Krossbooking wants a login. */
  async #openPage(day: string): Promise<CleaningPage | null> {
    const answer = await this.#ask(pagePath(day), {
      headers: { "X-Requested-With": "XMLHttpRequest" },
    });
    if (answer.status === 401) return null;
    if (answer.location !== null) {
      const { pathname } = new URL(answer.location, this.#address);
      if (pathname.includes("login")) return null;
      throw new KrossbookingError("changed", `page: sent to ${pathname}`);
    }
    if (answer.status !== 200) {
      throw new KrossbookingError("changed", `page: HTTP ${answer.status}`);
    }
    try {
      return readCleaningPage(answer.text, day);
    } catch (e) {
      if (e instanceof OtherPage) return null;
      if (!(e instanceof UnknownPage)) throw e;
      throw new KrossbookingError("changed", `page: ${e.message}`);
    }
  }

  async #logIn() {
    const { hotelId, username, password } = this.#login;
    if (this.#hasTriedLogin) {
      throw new KrossbookingError("changed", "it logs out at once");
    }
    this.#hasTriedLogin = true;
    const answer = await this.#ask(LOGIN_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(loginFields(hotelId, username, password)),
    });
    if (isWrongLogin(answer.status, answer.text)) {
      throw new KrossbookingError("login", `login: HTTP ${answer.status}`);
    }
    this.#loginGave = [
      `HTTP ${answer.status}`,
      `fields: ${namesIn(answer.text)}`,
      `cookies: ${this.#cookies.names}`,
    ].join(", ");
    if (answer.status < 200 || answer.status > 299) {
      throw new KrossbookingError("changed", `login: ${this.#loginGave}`);
    }
    this.#isLoggedIn = true;
  }

  get #address(): string {
    return `https://${this.#login.hotelId}.krossbooking.com`;
  }

  async #ask(path: string, init: RequestInit): Promise<Answer> {
    const headers = new Headers(init.headers);
    headers.set("Accept-Language", "en-GB,en;q=0.9");
    headers.set("User-Agent", "ArkaTasks");
    if (this.#cookies.header) headers.set("Cookie", this.#cookies.header);
    const what = path === LOGIN_PATH ? "login" : "page";
    let status: number;
    let location: string | null;
    let text: string;
    let isChallenge: boolean;
    try {
      const response = await fetch(`${this.#address}${path}`, {
        ...init,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT),
      });
      this.#cookies.remember(response.headers.getSetCookie());
      status = response.status;
      location = status >= 300 && status < 400
        ? response.headers.get("Location")
        : null;
      isChallenge = response.headers.has("cf-mitigated");
      text = await readText(response);
    } catch (e) {
      if (e instanceof KrossbookingError) throw e;
      const isLate = e instanceof DOMException && e.name === "TimeoutError";
      throw new KrossbookingError(
        "no-answer",
        `${what}: ${isLate ? "no answer in time" : "no connection"}`,
      );
    }
    if (status === 403 || isChallenge) {
      throw new KrossbookingError("blocked", `${what}: HTTP ${status}`);
    }
    if (status === 429 || status >= 500) {
      throw new KrossbookingError("no-answer", `${what}: HTTP ${status}`);
    }
    return { status, location, text };
  }
}

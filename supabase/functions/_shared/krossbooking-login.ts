/**
 * How Krossbooking's own login page (`/rct/login`) logs in, and what the answers mean. Only
 * this file knows it.
 *
 * Read in the public code of that page on 30 December 2026: the address, the header, the three
 * fields, and the answers that ask for more than a password. Tried from outside: a wrong login
 * is HTTP 404 with `error_code` 5.
 *
 * NOT TRIED YET, because it needs a real account: that the cookies of a good login also open
 * the cleaning page. The first "Test and save" on the website shows it.
 */

export const LOGIN_PATH = "/api/v6/auth/login";

export const loginRequest = (
  hotelId: string,
  username: string,
  password: string,
) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", "K-Sys": "KROSS" },
  body: JSON.stringify({ hotel_id: hotelId, username, password }),
});

const WRONG_LOGIN = 5;
/** With HTTP 403: first the user has to choose a new password, or to set up a second step. */
const RENEW_FIRST = 28;
const WANTS_RENEWAL = "it wants a new password or a second step first";

type Fields = Record<string, unknown>;

function readFields(text: string): Fields {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === "object" && value ? value as Fields : {};
  } catch {
    return {};
  }
}

/** Krossbooking's own HTTP 403. Any other one comes from its firewall. */
export const isRenewalWanted = (text: string): boolean =>
  readFields(text).error_code === RENEW_FIRST;

export type NotLoggedIn = {
  /** `refused`: the password can be right. Only a person can find out what is missing. */
  problem: "login" | "refused" | "changed";
  /** For the developer. No values: they can be private. */
  detail: string;
};
export type LoggedIn = { problem: null; properties: number };

/** What the answer to a login says. */
export function readLoginAnswer(
  status: number,
  text: string,
): LoggedIn | NotLoggedIn {
  const answer = readFields(text);
  const { error_code: error } = answer;
  if (error === WRONG_LOGIN || (status === 401 && error === undefined)) {
    return { problem: "login", detail: `HTTP ${status}` };
  }
  if (Number.isInteger(error)) {
    const detail = error === RENEW_FIRST ? WANTS_RENEWAL : `error ${error}`;
    return { problem: "refused", detail: `HTTP ${status}, ${detail}` };
  }
  const data = answer.data as Fields | undefined;
  if (status < 200 || status > 299 || !data) {
    const names = Object.keys(answer).filter((name) =>
      /^[\w-]{1,40}$/.test(name)
    );
    return {
      problem: "changed",
      detail: `HTTP ${status}, fields: ${
        names.slice(0, 12).join(" ") || "none"
      }`,
    };
  }
  if (data["2fa"]) return { problem: "refused", detail: "it asks for a code" };
  const force = data.force as Fields | null | undefined;
  if (force?.password || force?.tfa) {
    return { problem: "refused", detail: WANTS_RENEWAL };
  }
  const { properties } = data;
  return {
    problem: null,
    properties: Array.isArray(properties) ? properties.length : 0,
  };
}

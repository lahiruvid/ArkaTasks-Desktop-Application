/**
 * How Krossbooking's own login page (`/rct/login`) sends a login. Only this file knows it.
 *
 * NOT CONFIRMED YET. Known from outside, without an account: the address, that it takes JSON,
 * and its answer to a wrong login (HTTP 404 with `error_code` 5). Not known: the exact names of
 * the three fields, and whether the cookies of the answer also open the cleaning page. Confirm
 * them on the real login page before the first use: browser, F12, Network, `login`.
 */

export const LOGIN_PATH = "/api/v6/auth/login";

export const loginFields = (
  hotelId: string,
  username: string,
  password: string,
) => ({ hotel_id: hotelId, username, password });

const WRONG_LOGIN = 5;

/** Krossbooking says that the username or the password is wrong. */
export function isWrongLogin(status: number, text: string): boolean {
  if (status === 401) return true;
  try {
    const answer = JSON.parse(text) as { error_code?: unknown } | null;
    return status >= 400 && Number(answer?.error_code) === WRONG_LOGIN;
  } catch {
    return false;
  }
}

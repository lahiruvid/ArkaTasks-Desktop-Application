/** A Krossbooking login as the database keeps it: the password and the session are sealed. */

import type { Login } from "./krossbooking.ts";
import type { Safe } from "./seal.ts";

export type SavedLogin = Omit<Login, "password"> & {
  password: string;
  session: string | null;
};

const labelOf = (
  what: string,
  { hotelId, username }: Omit<Login, "password">,
) => JSON.stringify([what, hotelId, username]);

export async function sealLogin(
  safe: Safe,
  login: Login,
  session: string,
): Promise<{ password: string; session: string }> {
  return {
    password: await safe.close(login.password, labelOf("password", login)),
    session: await sealSession(safe, login, session),
  };
}

export const sealSession = (
  safe: Safe,
  login: Omit<Login, "password">,
  session: string,
): Promise<string> => safe.close(session, labelOf("session", login));

export async function openLogin(
  safe: Safe,
  saved: SavedLogin,
): Promise<{ login: Login; session: string | null }> {
  const { hotelId, username, session } = saved;
  return {
    login: {
      hotelId,
      username,
      password: await safe.open(saved.password, labelOf("password", saved)),
    },
    session: session && await safe.open(session, labelOf("session", saved)),
  };
}

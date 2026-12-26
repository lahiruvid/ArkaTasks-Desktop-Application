/** Every request to Supabase goes through here. */

import {
  checkConnection,
  disconnected,
  getConnection,
  isServerDown,
  pause,
} from "@/lib/connection";
import { reportProblem } from "@/lib/report-problem";

/** What the request was about. Never its query: that can hold an email. */
const nameOf = ({ pathname }: URL): string =>
  pathname.startsWith("/auth/")
    ? "the sign-in"
    : (pathname.split("/").pop() ?? pathname);

/** Failures that are part of the plan, or that the sign-in reports itself. */
function isExpected(url: URL, headers: Headers, status: number): boolean {
  if (url.pathname.endsWith("/auth/v1/logout")) return true;
  if (url.searchParams.get("grant_type") === "pkce") return true;
  // Nobody is signed in: the public key is all there is, and the database refuses it.
  const user = headers.get("authorization");
  const isAnonymous = !user || user === `Bearer ${headers.get("apikey")}`;
  return isAnonymous && (status === 401 || status === 403);
}

async function reason(response: Response): Promise<string> {
  try {
    const { code, error_code, message, msg } =
      (await response.json()) as Record<string, unknown>;
    return [code ?? error_code, message ?? msg].filter(Boolean).join(" ");
  } catch {
    return "The answer has no reason.";
  }
}

const urlOf = (input: RequestInfo | URL): URL =>
  new URL(input instanceof Request ? input.url : input);

const headersOf = (input: RequestInfo | URL, init?: RequestInit): Headers =>
  new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined)
  );

/** Tells the log about every failed request, so that none is lost. */
export const reportingFetch: typeof fetch = async (input, init) => {
  const url = urlOf(input);
  let response: Response;
  try {
    response = await fetch(input, init);
  } catch (e) {
    const isCancelled = e instanceof DOMException && e.name === "AbortError";
    if (!isCancelled) reportProblem("supabase", "Supabase: no connection", e);
    throw e;
  }
  if (!response.ok && !isExpected(url, headersOf(input, init), response.status))
    reportProblem(
      "supabase",
      `Supabase: ${nameOf(url)} failed with HTTP ${response.status}`,
      await reason(response.clone())
    );
  return response;
};

/** A request without an answer: maybe the connection is gone. */
const watchedFetch: typeof fetch = async (input, init) => {
  try {
    const response = await reportingFetch(input, init);
    if (isServerDown(response.status)) void checkConnection();
    return response;
  } catch (e) {
    void checkConnection();
    throw e;
  }
};

/** Until the next try for a new token, when the database answers and the sign-in does not. */
const TRY_AGAIN_AFTER = 5_000;

/**
 * Asks for a new token for as long as it takes. If this failed, the client would send the next
 * requests without a token, or even sign the owner out, although only the internet was gone.
 */
const newTokenFetch: typeof fetch = async (input, init) => {
  for (;;) {
    const response = await reportingFetch(input, init).catch(() => null);
    if (response && !isServerDown(response.status)) return response;
    await checkConnection();
    const now = getConnection();
    await (now === "online" ? pause(TRY_AGAIN_AFTER) : disconnected(now));
  }
};

const isForNewToken = (url: URL): boolean =>
  url.searchParams.get("grant_type") === "refresh_token";

/** For the Supabase client */
export const supabaseFetch: typeof fetch = (input, init) =>
  isForNewToken(urlOf(input))
    ? newTokenFetch(input, init)
    : watchedFetch(input, init);

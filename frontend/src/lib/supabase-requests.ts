/** Desktop app: every request to Supabase goes through here, so that no failed one is lost. */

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

export const reportingFetch: typeof fetch = async (input, init) => {
  const isRequest = input instanceof Request;
  const url = new URL(isRequest ? input.url : input);
  const headers = new Headers(
    init?.headers ?? (isRequest ? input.headers : undefined)
  );
  let response: Response;
  try {
    response = await fetch(input, init);
  } catch (e) {
    const isCancelled = e instanceof DOMException && e.name === "AbortError";
    if (!isCancelled) reportProblem("supabase", "Supabase: no connection", e);
    throw e;
  }
  if (!response.ok && !isExpected(url, headers, response.status))
    reportProblem(
      "supabase",
      `Supabase: ${nameOf(url)} failed with HTTP ${response.status}`,
      await reason(response.clone())
    );
  return response;
};

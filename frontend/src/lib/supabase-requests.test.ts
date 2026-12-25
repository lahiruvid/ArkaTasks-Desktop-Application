import { beforeEach, describe, expect, it, vi } from "vitest";
import * as connection from "@/lib/connection";
import { reportProblem } from "@/lib/report-problem";
import { reportingFetch, supabaseFetch } from "@/lib/supabase-requests";

vi.mock("@/lib/report-problem", () => ({ reportProblem: vi.fn() }));

const BASE = "https://project.example.test";
const KEY = "sb_publishable_example";
const answer = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", answer);

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const signedIn = { apikey: KEY, Authorization: "Bearer user-jwt" };
const anonymous = { apikey: KEY, Authorization: `Bearer ${KEY}` };

beforeEach(() => {
  answer.mockReset();
  vi.mocked(reportProblem).mockClear();
});

it("passes a good answer on without a word", async () => {
  answer.mockResolvedValue(json(200, [1]));
  const response = await reportingFetch(`${BASE}/rest/v1/app_state`, {
    headers: signedIn,
  });
  expect(await response.json()).toEqual([1]);
  expect(reportProblem).not.toHaveBeenCalled();
});

it("reports a failed request by its table, without the query", async () => {
  answer.mockResolvedValue(
    json(403, { code: "42501", message: "row-level security", details: "x" })
  );
  const response = await reportingFetch(
    `${BASE}/rest/v1/access_allowlist?email=eq.anna@example.com`,
    { method: "DELETE", headers: signedIn }
  );
  // The caller still gets the whole answer.
  expect(await response.json()).toMatchObject({ code: "42501" });
  expect(vi.mocked(reportProblem).mock.calls).toEqual([
    [
      "supabase",
      "Supabase: access_allowlist failed with HTTP 403",
      "42501 row-level security",
    ],
  ]);
});

it("reports a lost connection and an answer without a reason", async () => {
  answer.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const call = () => reportingFetch(`${BASE}/rest/v1/rpc/my_access`);
  await expect(call()).rejects.toThrow("Failed to fetch");
  answer.mockResolvedValueOnce(new Response("<html>", { status: 502 }));
  await call();
  expect(vi.mocked(reportProblem).mock.calls).toEqual([
    ["supabase", "Supabase: no connection", expect.any(TypeError)],
    [
      "supabase",
      "Supabase: my_access failed with HTTP 502",
      "The answer has no reason.",
    ],
  ]);
});

it("keeps quiet about failures that are part of the plan", async () => {
  answer.mockResolvedValue(json(403, { message: "refused" }));
  await reportingFetch(`${BASE}/rest/v1/app_state`, { headers: anonymous });
  await reportingFetch(`${BASE}/auth/v1/logout`, { headers: signedIn });
  await reportingFetch(`${BASE}/auth/v1/token?grant_type=pkce`);
  answer.mockRejectedValue(new DOMException("stopped", "AbortError"));
  await expect(reportingFetch(`${BASE}/rest/v1/jobs`)).rejects.toThrow();
  expect(reportProblem).not.toHaveBeenCalled();

  answer.mockResolvedValue(json(400, { error_code: "x", msg: "expired" }));
  await reportingFetch(`${BASE}/auth/v1/token?grant_type=refresh_token`);
  expect(vi.mocked(reportProblem).mock.calls).toEqual([
    ["supabase", "Supabase: the sign-in failed with HTTP 400", "x expired"],
  ]);
});

describe("without an answer", () => {
  const NEW_TOKEN = `${BASE}/auth/v1/token?grant_type=refresh_token`;
  const gone = () => Promise.reject(new TypeError("Failed to fetch"));
  /** Supabase answers again as soon as a test says so. */
  let isBack = () => {};

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(connection, "checkConnection").mockResolvedValue();
    vi.spyOn(connection, "disconnected").mockReturnValue(
      new Promise((resolve) => (isBack = resolve))
    );
    return () => vi.useRealTimers();
  });

  it("a request fails at once, and the connection is checked", async () => {
    answer.mockImplementation(gone);
    await expect(supabaseFetch(`${BASE}/rest/v1/jobs`)).rejects.toThrow();
    answer.mockResolvedValue(json(503, {}));
    const response = await supabaseFetch(`${BASE}/rest/v1/jobs`);
    expect(response.status).toBe(503);
    expect(connection.checkConnection).toHaveBeenCalledTimes(2);

    answer.mockResolvedValue(json(400, {}));
    await supabaseFetch(`${BASE}/rest/v1/jobs`);
    expect(connection.checkConnection).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["no internet", gone],
    ["a stopped project", () => Promise.resolve(json(402, {}))],
  ])("%s: a new token waits, for hours if need be", async (_name, fail) => {
    vi.spyOn(connection, "getConnection").mockReturnValue("no-internet");
    answer.mockImplementation(fail);
    const done = vi.fn();
    const token = supabaseFetch(NEW_TOKEN, { method: "POST" }).then(
      (response) => {
        done();
        return response.json() as Promise<unknown>;
      }
    );
    await vi.advanceTimersByTimeAsync(8 * 60 * 60_000);
    expect(done).not.toHaveBeenCalled();
    expect(answer).toHaveBeenCalledTimes(1);

    answer.mockResolvedValue(json(200, { access_token: "new" }));
    isBack();
    expect(await token).toEqual({ access_token: "new" });
  });

  it("tries again when only the sign-in does not work", async () => {
    vi.spyOn(connection, "getConnection").mockReturnValue("online");
    answer.mockResolvedValueOnce(json(500, {}));
    answer.mockResolvedValueOnce(json(200, { access_token: "new" }));
    const token = supabaseFetch(NEW_TOKEN);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await token).status).toBe(200);
  });

  it("does not wait for a token that is refused", async () => {
    answer.mockResolvedValue(json(400, { error_code: "session_not_found" }));
    expect((await supabaseFetch(NEW_TOKEN)).status).toBe(400);
    expect(connection.checkConnection).not.toHaveBeenCalled();
  });
});

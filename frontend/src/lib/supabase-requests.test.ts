import { beforeEach, expect, it, vi } from "vitest";
import { reportProblem } from "@/lib/report-problem";
import { reportingFetch } from "@/lib/supabase-requests";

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

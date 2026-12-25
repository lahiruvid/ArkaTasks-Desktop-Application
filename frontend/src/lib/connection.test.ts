import { beforeEach, describe, expect, it, vi } from "vitest";

const URL = "https://project.example.test";
const KEY = "sb_publishable_example_key_000000";
const answer = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", answer);

const status = (code: number) => new Response("{}", { status: code });
const gone = () => Promise.reject(new TypeError("Failed to fetch"));

/** Every test gets the module as it is when the app starts. */
let connection: typeof import("@/lib/connection");

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  answer.mockReset();
  localStorage.setItem(
    "dclean_cloud_config",
    JSON.stringify({ supabaseUrl: URL, supabaseAnonKey: KEY })
  );
  connection = await import("@/lib/connection");
  return () => vi.useRealTimers();
});

describe("askServer", () => {
  it("counts every answer of the database, also a refusal", async () => {
    answer.mockResolvedValue(status(401));
    expect(await connection.askServer()).toBe("online");
    const [url, init] = answer.mock.calls[0];
    expect(url).toBe(`${URL}/rest/v1/app_state?select=id&limit=1`);
    // Nothing of the session: this question can go out all day.
    expect(init?.headers).toEqual({ apikey: KEY });
  });

  it.each([402, 429, 500, 503, 540])("HTTP %i: the server", async (code) => {
    answer.mockResolvedValue(status(code));
    expect(await connection.askServer()).toBe("server-down");
  });

  it("no answer: the internet", async () => {
    answer.mockImplementation(gone);
    expect(await connection.askServer()).toBe("no-internet");
  });

  it("an answer that cannot be read: the server", async () => {
    answer.mockImplementation((_url, init) =>
      init?.mode === "no-cors" ? Promise.resolve(Response.error()) : gone()
    );
    expect(await connection.askServer()).toBe("server-down");
  });
});

describe("a request without an answer", () => {
  it("locks nothing when the next question is answered", async () => {
    answer.mockResolvedValue(status(200));
    await connection.checkConnection();
    expect(connection.isOnline()).toBe(true);
  });

  it("asks once, however many requests have failed", async () => {
    answer.mockResolvedValue(status(200));
    await Promise.all([1, 2, 3].map(() => connection.checkConnection()));
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it("locks the plan until Supabase answers and the access is checked", async () => {
    const seen: string[] = [];
    connection.onConnectionChange(() => seen.push(connection.getConnection()));
    const answered = vi.fn();
    connection.onServerAnswer(answered);
    const back = vi.fn();

    answer.mockImplementation(gone);
    await connection.checkConnection();
    void connection.untilOnline().then(back);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toEqual(["no-internet"]);

    // The router works again, and Supabase does not.
    answer.mockResolvedValue(status(503));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toEqual(["no-internet", "server-down"]);

    answer.mockResolvedValue(status(401));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(answered).toHaveBeenCalledTimes(1);
    expect(connection.isOnline()).toBe(false);
    expect(back).not.toHaveBeenCalled();

    connection.connected();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toEqual(["no-internet", "server-down", "online"]);
    expect(back).toHaveBeenCalledTimes(1);
    expect(answered).toHaveBeenCalledTimes(1);
  });

  it("asks at once when the computer has a network again", async () => {
    answer.mockImplementation(gone);
    await connection.checkConnection();
    const answered = vi.fn();
    connection.onServerAnswer(answered);
    answer.mockResolvedValue(status(401));
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toHaveBeenCalledTimes(1);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { reporting, reportProblem } from "@/lib/report-problem";

const desktop = vi.hoisted(() => ({
  isDesktopApp: vi.fn(() => true),
  sendProblem: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/lib/desktop", () => desktop);

beforeEach(() => {
  desktop.sendProblem.mockClear();
  // Every test starts long after the one before.
  vi.useFakeTimers({ now: Date.now() + 86_400_000 });
  return () => vi.useRealTimers();
});

describe("reportProblem", () => {
  it("sends the words of every kind of error", () => {
    const details = [
      "a sentence",
      new Error("plain"),
      new TypeError("Failed to fetch"),
      { code: "42501", message: "refused", details: null },
      new SyntaxError(`Unexpected token 'x', "x Anna Example" is not JSON`),
      undefined,
    ];
    details.forEach((e, i) => reportProblem("pdf", `Problem ${i}`, e));
    expect(desktop.sendProblem.mock.calls.flat()).toEqual(
      [
        "a sentence",
        "plain",
        "TypeError Failed to fetch",
        "42501 refused",
        "SyntaxError",
        "undefined",
      ].map((detail, i) => ({
        step: "pdf",
        title: `Problem ${i}`,
        detail,
        repeated: 0,
      }))
    );
  });

  it("tells a problem that repeats only once in half an hour, with its count", () => {
    const fail = () => reportProblem("supabase", "No connection", "offline");
    fail();
    fail();
    fail();
    reportProblem("supabase", "Another one", "offline");
    expect(desktop.sendProblem).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(31 * 60_000);
    fail();
    expect(desktop.sendProblem).toHaveBeenCalledTimes(3);
    expect(desktop.sendProblem).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "No connection", repeated: 2 })
    );
  });

  it("does nothing in a browser", () => {
    desktop.isDesktopApp.mockReturnValueOnce(false);
    reportProblem("pdf", "In the browser", "x");
    expect(desktop.sendProblem).not.toHaveBeenCalled();
  });
});

describe("reporting", () => {
  it("passes the result on, and reports a failure before the caller gets it", async () => {
    await expect(
      reporting("pdf", "PDF not made", () => Promise.resolve(1))
    ).resolves.toBe(1);
    expect(desktop.sendProblem).not.toHaveBeenCalled();
    const broken = () => Promise.reject(new Error("no font"));
    await expect(reporting("pdf", "PDF not made", broken)).rejects.toThrow(
      "no font"
    );
    expect(desktop.sendProblem).toHaveBeenCalledWith(
      expect.objectContaining({ title: "PDF not made", detail: "no font" })
    );
  });
});

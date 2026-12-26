import { describe, expect, it } from "vitest";
import { cleanTapKey, isJobDone } from "@/lib/day-progress";
import { normalizeJob } from "@/lib/records";

const job = (id: string, status: "pending" | "completed" | "cancelled") =>
  normalizeJob({ id, property_id: `p_${id}`, date: "2026-12-22", status });

describe("isJobDone", () => {
  it("counts a completed job, or a cleaner's tap", () => {
    const taps = new Set([cleanTapKey("p_b", "2026-12-22")]);
    expect(isJobDone(job("a", "completed"))).toBe(true);
    expect(isJobDone(job("b", "pending"))).toBe(false);
    expect(isJobDone(job("b", "pending"), taps)).toBe(true);
  });

  it("ignores a tap for another day and a tap on a cancelled job", () => {
    const taps = new Set([
      cleanTapKey("p_b", "2026-12-21"),
      cleanTapKey("p_x", "2026-12-22"),
    ]);
    expect(isJobDone(job("b", "pending"), taps)).toBe(false);
    expect(isJobDone(job("x", "cancelled"), taps)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  cleanTapKey,
  dayProgress,
  isJobDone,
  pendingFirst,
} from "@/lib/day-progress";
import { normalizeJob } from "@/lib/store";

const job = (id: string, status: "pending" | "completed" | "cancelled") =>
  normalizeJob({ id, property_id: `p_${id}`, date: "2026-12-22", status });

describe("day progress", () => {
  const jobs = [
    job("a", "completed"),
    job("b", "pending"),
    job("c", "pending"),
  ];

  it("counts done, left and total without cancelled jobs", () => {
    expect(dayProgress([...jobs, job("x", "cancelled")])).toEqual({
      done: 1,
      left: 2,
      total: 3,
    });
  });

  it("counts a cleaner tap as done", () => {
    const taps = new Set([cleanTapKey("p_b", "2026-12-22")]);
    expect(dayProgress(jobs, taps)).toEqual({ done: 2, left: 1, total: 3 });
  });

  it("ignores a tap for another day and a tap on a cancelled job", () => {
    const taps = new Set([
      cleanTapKey("p_b", "2026-12-21"),
      cleanTapKey("p_x", "2026-12-22"),
    ]);
    expect(isJobDone(jobs[1], taps)).toBe(false);
    expect(isJobDone(job("x", "cancelled"), taps)).toBe(false);
  });

  it("puts pending jobs first and keeps their order", () => {
    expect(pendingFirst(jobs).map((j) => j.id)).toEqual(["b", "c", "a"]);
  });
});

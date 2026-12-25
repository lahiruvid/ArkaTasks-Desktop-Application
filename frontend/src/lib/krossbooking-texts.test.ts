import { expect, it } from "vitest";
import {
  bedProblemText,
  sameDayTimes,
  timeTexts,
} from "@/lib/krossbooking-texts";

const details = {
  check_in_date: "2026-12-27",
  check_in_time: "16:00",
  check_out: "",
  guests: 6,
  beds_type: "",
  notes: "",
  changed_at: "",
};

it("shows both times of a same-day turnover, and says when one is missing", () => {
  const day = "2026-12-27";
  const texts = (check_out: string, check_in_time: string | null) =>
    timeTexts({ ...details, check_out, check_in_time }, day);
  expect(texts("10:00", "14:00")).toEqual({ out: "Out 10:00", in: "In 14:00" });
  expect(texts("", "14:00").out).toBe("Out time not given");
  expect(texts("10:00", null).in).toBe("In time not given");
  expect(texts("", null)).toEqual({
    out: "Out and In: time not given",
    in: "",
  });
});

it("shows only the known times next to the label Same-day", () => {
  const text = (check_out: string, check_in_time: string | null) =>
    sameDayTimes({ ...details, check_out, check_in_time });
  expect(text("10:00", "14:00")).toBe("Out 10:00 In 14:00");
  expect(text("", "14:00")).toBe("In 14:00");
  expect(text("10:00", null)).toBe("Out 10:00");
  expect(text("", null)).toBe("Time not given");
});

it("shows the date of a later check-in, and no check-in when there is none", () => {
  expect(timeTexts(details, "2026-12-23").in).toBe("In 27 Dec 16:00");
  expect(timeTexts(details, "2026-12-23", { short: true }).in).toBe(
    "In 27 Dec"
  );
  expect(timeTexts({ ...details, check_in_date: null }, "2026-12-23").in).toBe(
    ""
  );
});

it("says what is wrong with the beds", () => {
  expect(bedProblemText("too-few", 6, 5)).toBe("6 guests, beds for 5");
  expect(bedProblemText("not-set", 1, 0)).toBe("1 guest: set beds");
});

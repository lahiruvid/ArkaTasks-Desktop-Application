import { expect, it } from "vitest";
import { nextGuestsText } from "@/lib/krossbooking-texts";

const details = {
  check_in_date: "2026-12-27",
  check_in_time: "16:00",
  check_out: "",
  guests: 6,
  beds_type: "",
  notes: "",
  changed_at: "",
};

it("says when the next guests come, with and without a time", () => {
  expect(nextGuestsText(details)).toBe("27 Dec 16:00 · 6 guests");
  expect(nextGuestsText({ ...details, check_in_time: null, guests: 1 })).toBe(
    "27 Dec · 1 guest"
  );
  expect(nextGuestsText({ ...details, guests: null })).toBe("27 Dec 16:00");
  expect(
    nextGuestsText({ ...details, check_in_date: null, guests: null })
  ).toBe("No next guests yet");
});

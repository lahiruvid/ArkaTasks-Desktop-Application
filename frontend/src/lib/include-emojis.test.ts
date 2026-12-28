// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { readIncludeEmojis, saveIncludeEmojis } from "@/lib/include-emojis";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("is off until the owner turns it on, and stays as he left it", () => {
  expect(readIncludeEmojis()).toBe(false);
  saveIncludeEmojis(true);
  expect(readIncludeEmojis()).toBe(true);
  saveIncludeEmojis(false);
  expect(readIncludeEmojis()).toBe(false);
});

it("is off when the browser allows no storage", () => {
  const blocked = () => {
    throw new Error("not allowed");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  expect(() => saveIncludeEmojis(true)).not.toThrow();
  expect(readIncludeEmojis()).toBe(false);
});

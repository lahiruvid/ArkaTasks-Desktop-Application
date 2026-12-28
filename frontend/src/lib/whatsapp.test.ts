// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fitsInLink, openChat, openChats } from "@/lib/whatsapp";

const LONG = "Casa Olivo, 4 guests\n".repeat(80);
const open = vi.fn<typeof window.open>(() => null);
vi.stubGlobal("open", open);
const writeText = vi.fn<(text: string) => Promise<void>>();
Object.defineProperty(navigator, "clipboard", { value: { writeText } });
const opened = () => open.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  open.mockClear();
  writeText.mockReset().mockResolvedValue();
});

describe("openChat", () => {
  it("puts a short text into the chat", async () => {
    expect(await openChat("390000000001", "Hi & bye")).toBe("in-chat");
    expect(opened()).toEqual([
      "https://api.whatsapp.com/send?phone=390000000001&text=Hi%20%26%20bye",
    ]);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("keeps every character, also emojis, the euro sign and new lines", async () => {
    const message = "1. 👤 Anna\n   🏠 Casa Olivo & più\n   Pay: 35,00\u00a0€";
    await openChat("390000000001", message);
    const [url] = opened().map((address) => new URL(address));
    // The short wa.me would send the browser on, and without the emojis.
    expect(url.host).toBe("api.whatsapp.com");
    expect(url.search).toContain("%F0%9F%91%A4");
    expect(url.searchParams.get("text")).toBe(message);
  });

  it("copies a long one, because Windows ignores such a link", async () => {
    expect(await openChat("390000000001", LONG)).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(LONG);
    expect(opened()).toEqual(["https://wa.me/390000000001"]);
  });

  it("opens nothing when the text is neither in the link nor copied", async () => {
    writeText.mockRejectedValue(new Error("not allowed"));
    expect(await openChat("390000000001", LONG)).toBe("failed");
    expect(opened()).toEqual([]);
  });

  it("never makes a link of more than 2,000 characters", async () => {
    // "€" takes nine characters in a link, an emoji twelve.
    for (const letter of ["a", "€", "\n", "👤"])
      for (let length = 100; length <= 2100; length += 50)
        await openChat("393331234567890", letter.repeat(length));
    expect(Math.max(...opened().map((url) => url.length))).toBeLessThanOrEqual(
      2000
    );
    expect(fitsInLink("a".repeat(1900))).toBe(true);
    expect(fitsInLink("€".repeat(300))).toBe(false);
  });
});

it("opens all chats, and names the ones that the owner opens himself", async () => {
  vi.useFakeTimers();
  const message = (name: string, phone: string | null, text = "Hi") => ({
    name,
    phone,
    message: text,
  });
  const progress = vi.fn();
  const result = openChats(
    [
      message("Anna", "390000000001"),
      message("Bruno", null),
      message("Carla", "390000000003", LONG),
      message("Dario", "390000000004"),
    ],
    progress
  );
  await vi.runAllTimersAsync();
  expect(await result).toEqual({
    sent: 2,
    withoutPhone: 1,
    tooLong: ["Carla"],
  });
  expect(opened()).toHaveLength(2);
  expect(progress.mock.calls).toEqual([
    [1, 2],
    [2, 2],
  ]);
  vi.useRealTimers();
});

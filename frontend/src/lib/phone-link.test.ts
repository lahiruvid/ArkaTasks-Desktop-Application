import { expect, it } from "vitest";
import { toPhoneLink } from "@/lib/phone-link";
import { whatsAppShareUrl } from "@/lib/whatsapp";

it("takes a web address, also without https://", () => {
  expect(toPhoneLink(" https://cleaners.example.com/ ")).toBe(
    "https://cleaners.example.com"
  );
  expect(toPhoneLink("cleaners.example.com/app")).toBe(
    "https://cleaners.example.com/app"
  );
});

it.each([
  "http://cleaners.example.com",
  "javascript:alert(1)",
  "hello",
  "https://user:secret@example.com",
  "two words.com",
])("refuses %s", (text) => {
  expect(toPhoneLink(text)).toBeNull();
});

it("puts the whole text into the WhatsApp link", () => {
  expect(whatsAppShareUrl("Open: https://example.com/?a=1&b=2")).toBe(
    "https://wa.me/?text=Open%3A%20https%3A%2F%2Fexample.com%2F%3Fa%3D1%26b%3D2"
  );
});

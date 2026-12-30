/**
 * Encrypts what the database keeps for the owner: AES-256-GCM. The key is a secret of the
 * functions and is not in the database, so nobody can read a password there.
 */

import { Buffer } from "node:buffer";

const VERSION = "v1";
/** The size that GCM is made for. A new one for every text. */
const IV_BYTES = 12;

export type Safe = {
  /** `label` says what the text is and whose. It cannot be opened with another label. */
  close: (text: string, label: string) => Promise<string>;
  open: (sealed: string, label: string) => Promise<string>;
};

/** `key`: 32 bytes in base64. */
export async function openSafe(key: string): Promise<Safe> {
  const bytes = Buffer.from(key, "base64");
  if (bytes.length !== 32) throw new Error("The key must have 32 bytes");
  const aes = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  const options = (iv: Uint8Array<ArrayBuffer>, label: string) => ({
    name: "AES-GCM",
    iv,
    additionalData: new TextEncoder().encode(label),
  });
  return {
    async close(text, label) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const data = await crypto.subtle.encrypt(
        options(iv, label),
        aes,
        new TextEncoder().encode(text),
      );
      const parts = [iv, new Uint8Array(data)].map((part) =>
        Buffer.from(part).toString("base64url")
      );
      return [VERSION, ...parts].join(".");
    },
    async open(sealed, label) {
      const [version, iv = "", data = ""] = sealed.split(".");
      if (version !== VERSION) throw new Error("Not sealed by this program");
      const text = await crypto.subtle.decrypt(
        options(Uint8Array.from(Buffer.from(iv, "base64url")), label),
        aes,
        Uint8Array.from(Buffer.from(data, "base64url")),
      );
      return new TextDecoder().decode(text);
    },
  };
}

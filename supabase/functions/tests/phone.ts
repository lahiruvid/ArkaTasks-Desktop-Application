/** A phone that wants alerts: it reads a message the way a real one does. */

import { Buffer } from "node:buffer";
import {
  createDecipheriv,
  createECDH,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import * as webpush from "npm:web-push@4.0.0";
import type { Message, Phone, VapidKeys } from "../_shared/push.ts";
import type { Call } from "./fake-web.ts";

export const VAPID: VapidKeys = {
  ...webpush.generateVAPIDKeys(),
  subject: "mailto:dev@example.com",
};

export class FakePhone {
  readonly #ecdh = createECDH("prime256v1");
  readonly #auth = randomBytes(16);
  readonly address: Phone;

  constructor(name = "one") {
    this.#ecdh.generateKeys();
    this.address = {
      endpoint: `https://web.push.apple.com/${name}`,
      p256dh: this.#ecdh.getPublicKey("base64url"),
      auth: this.#auth.toString("base64url"),
    };
  }

  /** RFC 8188 and RFC 8291 */
  read(body: Uint8Array): Message {
    const data = Buffer.from(body);
    const salt = data.subarray(0, 16);
    const sender = data.subarray(21, 21 + data[20]);
    const info = Buffer.concat([
      Buffer.from("WebPush: info\0"),
      this.#ecdh.getPublicKey(),
      sender,
    ]);
    const secret = this.#ecdh.computeSecret(sender);
    const ikm = Buffer.from(hkdfSync("sha256", secret, this.#auth, info, 32));
    const part = (name: string, size: number) => {
      const label = Buffer.from(`Content-Encoding: ${name}\0`);
      return Buffer.from(hkdfSync("sha256", ikm, salt, label, size));
    };
    const text = data.subarray(21 + data[20]);
    const decipher = createDecipheriv(
      "aes-128-gcm",
      part("aes128gcm", 16),
      part("nonce", 12),
    );
    decipher.setAuthTag(text.subarray(-16));
    const plain = Buffer.concat([
      decipher.update(text.subarray(0, -16)),
      decipher.final(),
    ]);
    return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString());
  }
}

/** Who sent it, as a push service checks it (RFC 8292). Throws when the signature is wrong. */
export async function senderOf({ headers }: Call): Promise<{ aud: string }> {
  const [, token = "", key] =
    /^vapid t=([^,]+), k=(.+)$/.exec(headers.get("Authorization") ?? "") ?? [];
  if (key !== VAPID.publicKey) throw new Error("another key");
  const [head, claims, signature] = token.split(".");
  const bytes = (text: string) =>
    Uint8Array.from(Buffer.from(text, "base64url"));
  const isRight = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    await crypto.subtle.importKey(
      "raw",
      bytes(key),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    ),
    bytes(signature),
    new TextEncoder().encode(`${head}.${claims}`),
  );
  if (!isRight) throw new Error("the signature is wrong");
  return JSON.parse(Buffer.from(claims, "base64url").toString());
}

/** Encrypts a message for one phone and gives it to the push service of its browser. */

import * as webpush from "npm:web-push@4.0.0";
import type { Delivery, Message, Phone } from "./handler.ts";

export type VapidKeys = {
  publicKey: string;
  privateKey: string;
  /** mailto: or https: address where a push service can reach the developer. */
  subject: string;
};

/** After that the day is over anyway. */
const HOURS_TO_KEEP = 6;
/** One more try helps against a short failure. The next sync tries again as well. */
const TRIES = 2;

export const deliverWith =
  (keys: VapidKeys, send: typeof fetch = fetch) =>
  async (phone: Phone, message: Message): Promise<Delivery> => {
    try {
      const { endpoint, method, headers, body } = webpush
        .generateRequestDetails(
          {
            endpoint: phone.endpoint,
            keys: { p256dh: phone.p256dh, auth: phone.auth },
          },
          JSON.stringify(message),
          {
            vapidDetails: keys,
            TTL: HOURS_TO_KEEP * 3600,
            urgency: "high",
          },
        );
      for (let n = 1; n <= TRIES; n++) {
        const response = await send(endpoint, {
          method,
          headers: headers as Record<string, string>,
          body: new Uint8Array(body as Uint8Array),
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
        await response?.body?.cancel();
        if (response?.ok) return "sent";
        if (response?.status === 404 || response?.status === 410) return "gone";
        // Not the address: it belongs to one phone.
        console.error(
          `Push service answered ${response?.status ?? "nothing"} (try ${n})`,
        );
        if (response && response.status < 500 && response.status !== 429) break;
      }
    } catch {
      console.error("The message could not be made: check the VAPID keys");
    }
    return "failed";
  };

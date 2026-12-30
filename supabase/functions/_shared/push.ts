/** Encrypts a message for one phone and gives it to the push service of its browser. */

import * as webpush from "npm:web-push@4.0.0";

export type Phone = { endpoint: string; p256dh: string; auth: string };
export type Message = {
  title: string;
  body: string;
  /** A newer message with the same tag replaces the older one on the phone. */
  tag: string;
  /** The red number on the icon. */
  unseen: number;
};

/** "gone": Apple or Google does not know this phone any more. */
export type Delivery = "sent" | "failed" | "gone";

export type VapidKeys = {
  publicKey: string;
  privateKey: string;
  /** mailto: or https: address where a push service can reach the developer. */
  subject: string;
};

/** Only the push services of the browsers. Nobody can make a function call another address. */
const PUSH_HOSTS = [
  "push.apple.com",
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "notify.windows.com",
];

export function isPushAddress(endpoint: string): boolean {
  try {
    const { protocol, hostname, port, username } = new URL(endpoint);
    return (
      protocol === "https:" && port === "" && username === "" &&
      PUSH_HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`))
    );
  } catch {
    return false;
  }
}

/** After that the day is over anyway. */
const HOURS_TO_KEEP = 6;
/** One more try helps against a short failure. The next check tries again as well. */
const TRIES = 2;

export async function deliver(
  phone: Phone,
  message: Message,
  keys: VapidKeys,
): Promise<Delivery> {
  if (!isPushAddress(phone.endpoint)) return "gone";
  try {
    const { endpoint, method, headers, body } = webpush.generateRequestDetails(
      {
        endpoint: phone.endpoint,
        keys: { p256dh: phone.p256dh, auth: phone.auth },
      },
      JSON.stringify(message),
      { vapidDetails: keys, TTL: HOURS_TO_KEEP * 3600, urgency: "high" },
    );
    for (let n = 1; n <= TRIES; n++) {
      const response = await fetch(endpoint, {
        method,
        headers: headers as Record<string, string>,
        body: new Uint8Array(body as Uint8Array),
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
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
}

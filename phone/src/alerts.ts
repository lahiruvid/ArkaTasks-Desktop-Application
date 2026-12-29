/** Turning the alerts of this phone on and off. */

import { supabase } from "./supabase";

export type AlertState =
  /** This browser cannot get alerts. */
  | "not-possible"
  /** The owner has not been asked yet. */
  | "ask"
  /** He said no, or turned them off in the iPhone's settings. */
  | "blocked"
  | "on";

export function alertState(): AlertState {
  const isPossible =
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  if (!isPossible) return "not-possible";
  if (Notification.permission === "default") return "ask";
  return Notification.permission === "granted" ? "on" : "blocked";
}

export async function startWorker(): Promise<void> {
  if ("serviceWorker" in navigator)
    await navigator.serviceWorker.register("/sw.js");
}

const FUNCTION = "phone-alerts";

/** The key that this phone needs. Fetched before the button is pressed: an iPhone asks for the
 * permission only directly after a press. */
export async function readKey(): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{
    publicKey: string;
  }>(FUNCTION, { body: { action: "key" } });
  if (error || !data?.publicKey) throw new Error("No key");
  return data.publicKey;
}

const toBytes = (key: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(
    atob(key.replaceAll("-", "+").replaceAll("_", "/")),
    (letter) => letter.charCodeAt(0)
  );

const isSame = (a: ArrayBuffer | null | undefined, b: Uint8Array): boolean =>
  !!a && new Uint8Array(a).join() === b.join();

type Phone = { endpoint: string; p256dh: string; auth: string };

function toPhone(subscription: PushSubscription): Phone {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("No address");
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

/**
 * Gives this phone's address to the database. It runs at every start as well: an iPhone can
 * change the address at any time, and then the old one is dead.
 */
export async function savePhone(key: string): Promise<Phone> {
  const { pushManager } = await navigator.serviceWorker.ready;
  const applicationServerKey = toBytes(key);
  let subscription = await pushManager.getSubscription();
  if (
    subscription &&
    !isSame(subscription.options.applicationServerKey, applicationServerKey)
  ) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });
  const phone = toPhone(subscription);
  const { error } = await supabase.rpc("phone_subscribe", {
    p_endpoint: phone.endpoint,
    p_p256dh: phone.p256dh,
    p_auth: phone.auth,
  });
  if (error) throw new Error(error.message);
  return phone;
}

/** Asks for the permission. True: the first message is on its way to this phone. */
export async function turnOn(key: string): Promise<boolean> {
  if ((await Notification.requestPermission()) !== "granted") return false;
  const phone = await savePhone(key);
  const { error } = await supabase.functions.invoke(FUNCTION, {
    body: { action: "test", phone },
  });
  if (error) throw new Error("The first message did not get through");
  return true;
}

/** The red number on the icon. */
export async function showNumber(unseen: number): Promise<void> {
  if (!("setAppBadge" in navigator)) return;
  await (
    unseen > 0 ? navigator.setAppBadge(unseen) : navigator.clearAppBadge()
  ).catch(() => undefined);
}

/** Signs out. This phone gets no more alerts, whoever has it. */
export async function signOut(): Promise<void> {
  try {
    const worker = await navigator.serviceWorker?.getRegistration();
    const subscription = await worker?.pushManager?.getSubscription();
    if (subscription) {
      await supabase.rpc("phone_unsubscribe", {
        p_endpoint: subscription.endpoint,
      });
      await subscription.unsubscribe();
    }
  } catch {
    // Signing out matters more. A dead address leaves the database by itself.
  }
  await showNumber(0);
  await supabase.auth.signOut({ scope: "local" });
}

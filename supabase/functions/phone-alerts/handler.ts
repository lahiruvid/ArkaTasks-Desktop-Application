/**
 * Sends "New check-in today" to the owner's phones. The desktop app calls it after a sync, and
 * the phone page calls it when alerts are turned on.
 *
 * It has no rights of its own: every database call carries the caller's token, and the
 * database lets only an admin through. No service_role key.
 */

export type Phone = { endpoint: string; p256dh: string; auth: string };
export type Alert = { jobId: string; place: string; time: string | null };
export type Message = {
  title: string;
  body: string;
  /** A newer message with the same tag replaces the older one on the phone. */
  tag: string;
  /** The red number on the icon. */
  unseen: number;
};
type Taken = { alerts: Alert[]; phones: Phone[]; unseen: number };

/** "gone": Apple or Google does not know this phone any more. */
export type Delivery = "sent" | "failed" | "gone";

export type Settings = {
  supabaseUrl: string;
  /** Not a secret: the phone page needs it to turn alerts on. */
  vapidPublicKey: string;
  deliver: (phone: Phone, message: Message) => Promise<Delivery>;
};

/** Only the push services of the browsers. Nobody can make this function call another address. */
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

export const alertMessage = (alert: Alert, unseen: number): Message => ({
  title: "🔴 New check-in today",
  body: alert.time
    ? `${alert.place}: guests come at ${alert.time}.`
    : `${alert.place}: guests come today. No time given.`,
  tag: alert.jobId,
  unseen,
});

const TEST_MESSAGE: Message = {
  title: "Alerts are on",
  body: "You get a message when a check-in is added today.",
  tag: "test",
  unseen: 0,
};

const HEADERS = {
  // No cookies are used: without the admin's own token nothing happens.
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST",
};

const reply = (status: number, body: unknown) =>
  Response.json(body, { status, headers: HEADERS });

class DatabaseError extends Error {
  constructor(readonly status: number, name: string) {
    super(`${name} failed with HTTP ${status}`);
  }
}

/** Calls a database function as the person who called us. */
const databaseOf =
  (request: Request, { supabaseUrl }: Settings) =>
  async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        Authorization: request.headers.get("Authorization") ?? "",
        apikey: request.headers.get("apikey") ?? "",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    if (!response.ok) throw new DatabaseError(response.status, name);
    return (text ? JSON.parse(text) : null) as T;
  };

type Database = ReturnType<typeof databaseOf>;

async function sendAlerts(database: Database, { deliver }: Settings) {
  const taken = await database<Taken>("phone_alerts_take");
  const phones = taken.phones.filter((p) => isPushAddress(p.endpoint));
  const sent: string[] = [];
  const failed: string[] = [];
  const gone = new Set(
    taken.phones.filter((p) => !phones.includes(p)).map((p) => p.endpoint),
  );
  for (const alert of taken.alerts) {
    const message = alertMessage(alert, taken.unseen);
    const results = await Promise.all(phones.map(async (phone) => {
      if (gone.has(phone.endpoint)) return "gone";
      const result = await deliver(phone, message);
      if (result === "gone") gone.add(phone.endpoint);
      return result;
    }));
    (results.includes("sent") ? sent : failed).push(alert.jobId);
  }
  if (taken.alerts.length > 0) {
    await database("phone_alerts_done", {
      p_sent: sent,
      p_failed: failed,
      p_gone: [...gone],
    });
  }
  return { sent: sent.length, failed: failed.length };
}

const isPhone = (value: unknown): value is Phone => {
  const { endpoint, p256dh, auth } = (value ?? {}) as Partial<Phone>;
  return [endpoint, p256dh, auth].every((v) => typeof v === "string") &&
    isPushAddress(endpoint as string);
};

export async function handle(
  request: Request,
  settings: Settings,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: HEADERS });
  }
  if (request.method !== "POST") return reply(405, { error: "POST only" });
  const database = databaseOf(request, settings);
  try {
    const body = await request.json().catch(() => ({})) as {
      action?: string;
      phone?: unknown;
    };
    if (body.action === "send") {
      return reply(200, await sendAlerts(database, settings));
    }
    if (!(await database<boolean>("is_admin"))) {
      return reply(403, { error: "Only an admin can do this" });
    }
    if (body.action === "key") {
      return reply(200, { publicKey: settings.vapidPublicKey });
    }
    if (body.action === "test" && isPhone(body.phone)) {
      const result = await settings.deliver(body.phone, TEST_MESSAGE);
      return reply(result === "sent" ? 200 : 502, { result });
    }
    return reply(400, { error: "Unknown request" });
  } catch (e) {
    // The name of the function and a status. Never a token, an address or a place.
    const isRefused = e instanceof DatabaseError &&
      (e.status === 401 || e.status === 403);
    console.error(e instanceof DatabaseError ? e.message : "Alerts not sent");
    return isRefused
      ? reply(403, { error: "Only an admin can do this" })
      : reply(502, { error: "The alerts could not be sent" });
  }
}

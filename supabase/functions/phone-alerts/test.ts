/** `deno test --allow-net=127.0.0.1 --allow-env --allow-read` in this folder. No real server, no real keys. */

import {
  deepStrictEqual as assertEquals,
  ok as assert,
} from "node:assert/strict";
import * as webpush from "npm:web-push@4.0.0";
import {
  createDecipheriv,
  createECDH,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { Buffer } from "node:buffer";
import { deliverWith } from "./deliver.ts";
import {
  alertMessage,
  type Delivery,
  handle,
  isPushAddress,
  type Message,
  type Phone,
} from "./handler.ts";

const ALERT = { jobId: "j1", place: "Via Zamboni 12", time: "15:00" };
const phone = (n: number): Phone => ({
  endpoint: `https://web.push.apple.com/${n}`,
  p256dh: "k",
  auth: "a",
});

/** A fake database that answers each function, and phones that answer as told. */
async function run(
  body: unknown,
  rpc: Record<string, unknown>,
  deliver: (phone: Phone, m: Message) => Delivery = () => "sent",
) {
  const calls: { name: string; args: unknown; token: string | null }[] = [];
  const messages: [string, Message][] = [];
  const server = Deno.serve(
    { port: 0, hostname: "127.0.0.1", onListen() {} },
    async (request) => {
      const name = new URL(request.url).pathname.split("/").pop() ?? "";
      calls.push({
        name,
        args: await request.json(),
        token: request.headers.get("Authorization"),
      });
      return name in rpc
        ? Response.json(rpc[name])
        : Response.json({ code: "42501" }, { status: 403 });
    },
  );
  const response = await handle(
    new Request("https://f.example.test", {
      method: "POST",
      headers: { Authorization: "Bearer owner", apikey: "public" },
      body: JSON.stringify(body),
    }),
    {
      supabaseUrl: `http://127.0.0.1:${server.addr.port}`,
      vapidPublicKey: "public-vapid",
      deliver: (p, m) => {
        messages.push([p.endpoint, m]);
        return Promise.resolve(deliver(p, m));
      },
    },
  );
  const reply = await response.json();
  await server.shutdown();
  return { status: response.status, reply, calls, messages };
}

const taken = (phones: Phone[]) => ({
  phone_alerts_take: { alerts: [ALERT], phones, unseen: 1 },
  phone_alerts_done: null,
});

Deno.test("sends every alert to every phone, as the caller", async () => {
  const { reply, calls, messages } = await run(
    { action: "send" },
    taken([phone(1), phone(2)]),
  );
  assertEquals(reply, { sent: 1, failed: 0 });
  assertEquals(messages.length, 2);
  assertEquals(messages[0][1], {
    title: "🔴 New check-in today",
    body: "Via Zamboni 12: guests come at 15:00.",
    tag: "j1",
    unseen: 1,
  });
  assert(calls.every((c) => c.token === "Bearer owner"));
  assertEquals(calls[1].args, { p_sent: ["j1"], p_failed: [], p_gone: [] });
});

Deno.test("forgets a phone that is gone, and one phone is enough", async () => {
  const { calls } = await run(
    { action: "send" },
    taken([phone(1), phone(2)]),
    (p) => (p.endpoint.endsWith("1") ? "gone" : "sent"),
  );
  assertEquals(calls[1].args, {
    p_sent: ["j1"],
    p_failed: [],
    p_gone: [phone(1).endpoint],
  });
});

Deno.test("an alert that reached no phone waits for the next sync", async () => {
  const { calls } = await run(
    { action: "send" },
    taken([phone(1)]),
    () => "failed",
  );
  assertEquals(calls[1].args, { p_sent: [], p_failed: ["j1"], p_gone: [] });
});

Deno.test("never calls an address that is no push service", async () => {
  const bad = { ...phone(1), endpoint: "https://intranet.example.test/x" };
  const { messages, calls } = await run({ action: "send" }, taken([bad]));
  assertEquals(messages, []);
  assertEquals((calls[1].args as { p_gone: string[] }).p_gone, [bad.endpoint]);
  for (
    const url of [
      "http://web.push.apple.com/1",
      "https://web.push.apple.com.evil.example/1",
      "https://evilpush.apple.com/1",
      "https://web.push.apple.com:8443/1",
      "nonsense",
    ]
  ) assert(!isPushAddress(url), url);
});

Deno.test("nothing to send", async () => {
  const { reply, calls } = await run({ action: "send" }, {
    phone_alerts_take: { alerts: [], phones: [], unseen: 0 },
  });
  assertEquals(reply, { sent: 0, failed: 0 });
  assertEquals(calls.length, 1);
});

Deno.test("only an admin", async () => {
  assertEquals((await run({ action: "send" }, {})).status, 403);
  assertEquals((await run({ action: "key" }, { is_admin: false })).status, 403);
  const test = { action: "test", phone: phone(1) };
  const refused = await run(test, { is_admin: false });
  assertEquals([refused.status, refused.messages.length], [403, 0]);
});

Deno.test("the phone page: its key and a first message", async () => {
  const key = await run({ action: "key" }, { is_admin: true });
  assertEquals(key.reply, { publicKey: "public-vapid" });
  const first = await run({ action: "test", phone: phone(1) }, {
    is_admin: true,
  });
  assertEquals([first.status, first.messages[0][1].title], [
    200,
    "Alerts are on",
  ]);
  const bad = {
    action: "test",
    phone: { ...phone(1), endpoint: "https://x.test" },
  };
  assertEquals((await run(bad, { is_admin: true })).status, 400);
});

Deno.test("a time that Krossbooking does not give is said", () => {
  assertEquals(
    alertMessage({ ...ALERT, time: null }, 1).body,
    "Via Zamboni 12: guests come today. No time given.",
  );
});

/** Reads a message the way a phone does (RFC 8188 and RFC 8291). */
function decrypt(
  body: Buffer,
  ecdh: ReturnType<typeof createECDH>,
  auth: Buffer,
) {
  const salt = body.subarray(0, 16);
  const sender = body.subarray(21, 21 + body[20]);
  const info = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    ecdh.getPublicKey(),
    sender,
  ]);
  const ikm = Buffer.from(
    hkdfSync("sha256", ecdh.computeSecret(sender), auth, info, 32),
  );
  const part = (name: string, size: number) =>
    Buffer.from(
      hkdfSync(
        "sha256",
        ikm,
        salt,
        Buffer.from(`Content-Encoding: ${name}\0`),
        size,
      ),
    );
  const data = body.subarray(21 + body[20]);
  const d = createDecipheriv(
    "aes-128-gcm",
    part("aes128gcm", 16),
    part("nonce", 12),
  );
  d.setAuthTag(data.subarray(-16));
  const text = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
  return JSON.parse(text.subarray(0, text.lastIndexOf(2)).toString());
}

Deno.test("a phone can read the message, and the push service knows the sender", async () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const { publicKey, privateKey } = webpush.generateVAPIDKeys();
  const answers = [503, 201];
  const requests: RequestInit[] = [];
  const deliver = deliverWith(
    { publicKey, privateKey, subject: "mailto:dev@example.com" },
    ((_url: string, init: RequestInit) => {
      requests.push(init);
      return Promise.resolve(new Response(null, { status: answers.shift() }));
    }) as typeof fetch,
  );
  const target = {
    endpoint: "https://web.push.apple.com/1",
    p256dh: ecdh.getPublicKey("base64url"),
    auth: auth.toString("base64url"),
  };
  const message = alertMessage(ALERT, 1);
  assertEquals(await deliver(target, message), "sent");
  assertEquals(requests.length, 2);
  const { body, headers } = requests[1];
  assertEquals(decrypt(Buffer.from(body as Uint8Array), ecdh, auth), message);
  const sent = headers as Record<string, string>;
  assertEquals([String(sent.TTL), sent.Urgency], ["21600", "high"]);

  const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(sent.Authorization) ??
    [];
  assertEquals(key, publicKey);
  const [head, claims, signature] = token.split(".");
  const bytes = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
  const verifier = await crypto.subtle.importKey(
    "raw",
    bytes(publicKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  assert(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifier,
      bytes(signature),
      new TextEncoder().encode(`${head}.${claims}`),
    ),
  );
  assertEquals(
    JSON.parse(Buffer.from(claims, "base64url").toString()).aud,
    "https://web.push.apple.com",
  );

  answers.push(410);
  assertEquals(await deliver(target, message), "gone");
  answers.push(400);
  assertEquals(await deliver(target, message), "failed");
  assertEquals(await deliver({ ...target, p256dh: "bad" }, message), "failed");
});

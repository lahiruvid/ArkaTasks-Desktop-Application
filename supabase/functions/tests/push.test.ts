import { deepStrictEqual as assertEquals, ok } from "node:assert/strict";
import { deliver, isPushAddress } from "../_shared/push.ts";
import { withWeb } from "./fake-web.ts";
import { FakePhone, senderOf, VAPID } from "./phone.ts";

const MESSAGE = { title: "🔴 Title", body: "Text", tag: "t", unseen: 1 };

Deno.test("a phone can read the message, and Apple knows the sender", async () => {
  const phone = new FakePhone();
  const answers = [503, 201];
  await withWeb({
    "web.push.apple.com": () => new Response(null, { status: answers.shift() }),
  }, async (calls) => {
    assertEquals(await deliver(phone.address, MESSAGE, VAPID), "sent");
    assertEquals(calls.length, 2, "one more try after a short failure");
    const [, call] = calls;
    assertEquals(phone.read(call.bytes), MESSAGE);
    assertEquals((await senderOf(call)).aud, "https://web.push.apple.com");
    assertEquals(
      [call.headers.get("TTL"), call.headers.get("Urgency")],
      ["21600", "high"],
    );
  });
});

Deno.test("knows a phone that is gone from one that cannot be reached", async () => {
  const phone = new FakePhone();
  for (
    const [status, result] of [[410, "gone"], [404, "gone"], [
      400,
      "failed",
    ]] as const
  ) {
    await withWeb({
      "web.push.apple.com": () => new Response(null, { status }),
    }, async (calls) => {
      assertEquals(await deliver(phone.address, MESSAGE, VAPID), result);
      assertEquals(calls.length, 1);
    });
  }
  await withWeb({}, async () => {
    assertEquals(await deliver(phone.address, MESSAGE, VAPID), "failed");
    const broken = { ...phone.address, p256dh: "bad" };
    assertEquals(await deliver(broken, MESSAGE, VAPID), "failed");
  });
});

Deno.test("never calls an address that is no push service", async () => {
  for (
    const endpoint of [
      "http://web.push.apple.com/1",
      "https://web.push.apple.com.evil.example/1",
      "https://evilpush.apple.com/1",
      "https://web.push.apple.com:8443/1",
      "https://x@web.push.apple.com/1",
      "https://intranet.example.test/1",
      "nonsense",
    ]
  ) {
    ok(!isPushAddress(endpoint), endpoint);
    await withWeb({}, async (calls) => {
      const phone = { ...new FakePhone().address, endpoint };
      assertEquals(await deliver(phone, MESSAGE, VAPID), "gone");
      assertEquals(calls, []);
    });
  }
});

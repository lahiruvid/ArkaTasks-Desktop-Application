import {
  deepStrictEqual as assertEquals,
  ok,
  rejects,
} from "node:assert/strict";
import { Buffer } from "node:buffer";
import { openLogin, sealLogin } from "../_shared/saved-login.ts";
import { openSafe } from "../_shared/seal.ts";

const key = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
const LOGIN = {
  hotelId: "demo-hotel",
  username: "mario",
  password: "pässword 🌞",
};

Deno.test("what goes in comes out, and looks different every time", async () => {
  const safe = await openSafe(key());
  const [first, second] = [
    await sealLogin(safe, LOGIN, "session"),
    await sealLogin(safe, LOGIN, "session"),
  ];
  ok(first.password !== second.password);
  ok(!Object.values(first).join().includes("word"));
  ok(first.password.startsWith("v1."));
  assertEquals(await openLogin(safe, { ...LOGIN, ...first }), {
    login: LOGIN,
    session: "session",
  });
  assertEquals(
    (await openLogin(safe, { ...LOGIN, ...first, session: null })).session,
    null,
  );
});

Deno.test("it opens only with its key, unchanged, and for its own login", async () => {
  const safe = await openSafe(key());
  const sealed = await sealLogin(safe, LOGIN, "session");
  const saved = { ...LOGIN, ...sealed };
  await rejects(openLogin(await openSafe(key()), saved));
  const last = sealed.password.at(-6) === "A" ? "B" : "A";
  const broken = sealed.password.slice(0, -6) + last +
    sealed.password.slice(-5);
  await rejects(openLogin(safe, { ...saved, password: broken }));
  await rejects(openLogin(safe, { ...saved, hotelId: "other-hotel" }));
  await rejects(openLogin(safe, { ...saved, username: "luigi" }));
  // A session is no password.
  await rejects(openLogin(safe, { ...saved, password: sealed.session }));
  await rejects(openLogin(safe, { ...saved, password: "plain text" }));
});

Deno.test("a key that is too short is refused", async () => {
  await rejects(openSafe(Buffer.from("short").toString("base64")));
});

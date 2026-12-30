import { deepStrictEqual as assertEquals, ok } from "node:assert/strict";
import { openLogin } from "../_shared/saved-login.ts";
import { openSafe } from "../_shared/seal.ts";
import { answer } from "../phone/answer.ts";
import { type Call, FakeKrossbooking, withWeb } from "./fake-web.ts";
import { FakePhone, VAPID } from "./phone.ts";

const safe = await openSafe(btoa("k".repeat(32)));

/** Sends a request of the website. `isAdmin`: what the database says about the caller. */
async function ask(
  body: unknown,
  { isAdmin = true, fake = new FakeKrossbooking(), method = "POST" }: {
    isAdmin?: boolean | null;
    fake?: FakeKrossbooking;
    method?: string;
  } = {},
) {
  const rpc: Call[] = [];
  const pushed: Uint8Array[] = [];
  let response = new Response();
  // The page of the fake hotel is about one day, so it gets the date of today.
  const today = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome" })
    .format(new Date());
  fake.page = fake.page.replace('value="25/12/2026"', `value="${today}"`);
  await withWeb({
    "project.example.test": (call) => {
      rpc.push(call);
      if (isAdmin === null) return new Response("{}", { status: 401 });
      return call.url.pathname.endsWith("/is_admin")
        ? Response.json(isAdmin)
        : new Response(null, { status: 204 });
    },
    "demo-hotel.krossbooking.com": fake.answer,
    "web.push.apple.com": ({ bytes }) => {
      pushed.push(bytes);
      return new Response(null, { status: 201 });
    },
  }, async () => {
    response = await answer(
      new Request("https://project.example.test/functions/v1/phone", {
        method,
        headers: { Authorization: "Bearer owner", apikey: "public" },
        body: method === "POST" ? JSON.stringify(body) : undefined,
      }),
      { supabaseUrl: "https://project.example.test", safe, vapid: VAPID },
    );
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    reply: text ? JSON.parse(text) : null,
    rpc,
    pushed,
    fake,
  };
}

const LOGIN = {
  action: "save-login",
  address: "https://demo-hotel.krossbooking.com/rct/login",
  username: " mario ",
  password: "right password",
};

Deno.test("only an admin", async () => {
  for (const isAdmin of [false, null]) {
    for (const body of [{ action: "key" }, LOGIN, "nonsense"]) {
      const { status, fake, rpc } = await ask(body, { isAdmin });
      assertEquals([status, fake.logins, rpc.length], [403, 0, 1]);
    }
  }
});

Deno.test("a browser may ask from the website", async () => {
  const { status, headers, rpc } = await ask(null, { method: "OPTIONS" });
  assertEquals([status, rpc.length], [204, 0]);
  const allowed = headers.get("Access-Control-Allow-Headers") ?? "";
  for (
    const name of [
      "authorization",
      "apikey",
      "content-type",
      "x-client-info",
      "x-region",
    ]
  ) {
    ok(allowed.includes(name), name);
  }
  assertEquals((await ask(null, { method: "GET" })).status, 405);
});

Deno.test("a login is tried and then saved sealed", async () => {
  const { reply, rpc, fake } = await ask(LOGIN);
  assertEquals(reply, { problem: null, checkOuts: 4 });
  assertEquals(fake.logins, 1);
  const save = rpc[1];
  assertEquals(save.url.pathname, "/rest/v1/rpc/phone_login_save");
  assertEquals(save.headers.get("Authorization"), "Bearer owner");
  ok(!save.body.includes("right password"));
  const args = JSON.parse(save.body);
  assertEquals([args.p_hotel, args.p_username], ["demo-hotel", "mario"]);
  assertEquals(args.p_pages[0].rooms.length, 4);
  const { login } = await openLogin(safe, {
    hotelId: "demo-hotel",
    username: "mario",
    password: args.p_password,
    session: args.p_session,
  });
  assertEquals(login.password, "right password");
});

Deno.test("a login that does not work is not saved", async () => {
  const wrong = await ask({ ...LOGIN, password: "wrong" });
  assertEquals(wrong.reply, { problem: "login", detail: "login: HTTP 404" });
  assertEquals(wrong.rpc.length, 1);
  const other = await ask({ ...LOGIN, address: "https://evil.example.com" });
  assertEquals(other.reply, { problem: "address", detail: "" });
  for (
    const bad of [
      { ...LOGIN, password: "" },
      { ...LOGIN, username: "  " },
      { ...LOGIN, address: 5 },
      { action: "nonsense" },
      null,
    ]
  ) assertEquals((await ask(bad)).status, 400);
});

Deno.test("the key and a first message", async () => {
  assertEquals((await ask({ action: "key" })).reply, {
    publicKey: VAPID.publicKey,
  });
  const phone = new FakePhone();
  const first = await ask({ action: "test", phone: phone.address });
  assertEquals(first.status, 200);
  assertEquals(phone.read(first.pushed[0]).title, "Alerts are on");
  const bad = { ...phone.address, endpoint: "https://x.test" };
  assertEquals((await ask({ action: "test", phone: bad })).status, 400);
});

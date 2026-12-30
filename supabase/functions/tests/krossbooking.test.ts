import {
  deepStrictEqual as assertEquals,
  ok,
  rejects,
} from "node:assert/strict";
import {
  Krossbooking,
  KrossbookingError,
  pagePath,
  type Problem,
  readHotelId,
} from "../_shared/krossbooking.ts";
import { type Call, FakeKrossbooking, withWeb } from "./fake-web.ts";

const LOGIN = {
  hotelId: "demo-hotel",
  username: "mario",
  password: "right password",
};
const DAY = "2026-12-25";

const visit = (
  test: (fake: FakeKrossbooking, calls: Call[]) => Promise<void>,
) => {
  const fake = new FakeKrossbooking();
  return withWeb(
    { "demo-hotel.krossbooking.com": fake.answer },
    (calls) => test(fake, calls),
  );
};

async function fails(
  run: Promise<unknown>,
  problem: Problem,
  detail: string,
) {
  await rejects(run, (e) => {
    ok(e instanceof KrossbookingError);
    assertEquals([e.problem, e.message], [problem, detail]);
    for (const secret of ["right", "wrong", "mario", "secret"]) {
      ok(!e.message.includes(secret), e.message);
    }
    return true;
  });
}

Deno.test("only a hotel of Krossbooking gets a password", () => {
  for (
    const good of [
      " Demo-Hotel ",
      "https://demo-hotel.krossbooking.com",
      "demo-hotel.krossbooking.com/rct/login",
    ]
  ) assertEquals(readHotelId(good), "demo-hotel");
  for (
    const bad of [
      "",
      "a.b",
      "https://evil.example.com/",
      "http://demo-hotel.krossbooking.com",
      "https://demo-hotel.krossbooking.com.example.com",
      "https://demo@evil",
      "demo-hotel.krossbooking.com:8443",
      "-a",
      "a-",
      "a b",
      "é",
      "a".repeat(64),
    ]
  ) assertEquals(readHotelId(bad), null, bad);
});

Deno.test("the request is the one of the cleaning page", () => {
  assertEquals(
    pagePath("2026-03-05", 1_772_700_000_000),
    "/admin/pulizia?data=05%2F03%2F2026&cod_user=&arr=0&id_rooms=&dep=1&per=0&emp=0&time=1772700000000",
  );
});

Deno.test("logs in once and keeps the session for the next visit", () =>
  visit(async (fake, calls) => {
    const first = new Krossbooking(LOGIN, null);
    assertEquals((await first.readDay(DAY)).rooms.length, 4);
    await first.readDay(DAY);
    assertEquals(fake.logins, 1);
    assertEquals(calls[1].headers.get("Cookie")?.includes("lang=en"), true);
    assertEquals(calls[1].headers.get("User-Agent"), "ArkaTasks");
    // As the login page sends it.
    const [{ url, method, headers, body }] = calls;
    assertEquals(
      [method, url.href, headers.get("K-Sys"), headers.get("Content-Type")],
      [
        "POST",
        "https://demo-hotel.krossbooking.com/api/v6/auth/login",
        "KROSS",
        "application/json",
      ],
    );
    assertEquals(JSON.parse(body), {
      hotel_id: "demo-hotel",
      username: "mario",
      password: "right password",
    });

    const second = new Krossbooking(LOGIN, first.session);
    assertEquals((await second.readDay(DAY)).rooms.length, 4);
    assertEquals(fake.logins, 1);
  }));

Deno.test("logs in again when the session is over", () =>
  visit(async (fake) => {
    const first = new Krossbooking(LOGIN, null);
    await first.readDay(DAY);
    fake.sessions.clear();
    const second = new Krossbooking(LOGIN, first.session);
    assertEquals((await second.readDay(DAY)).rooms.length, 4);
    assertEquals(fake.logins, 2);
    ok(second.session !== first.session);
  }));

Deno.test("a login page instead of the cleaning page is the end of a session too", () =>
  visit(async (fake) => {
    const { page } = fake;
    fake.trouble = ({ url }) =>
      fake.logins === 0 && url.pathname.startsWith("/admin")
        ? new Response("<h1>Sign in</h1>")
        : undefined;
    fake.page = page;
    assertEquals(
      (await new Krossbooking(LOGIN, "[]").readDay(DAY)).rooms.length,
      4,
    );
    assertEquals(fake.logins, 1);
  }));

Deno.test("a wrong password is tried once", () =>
  visit(async (fake) => {
    const wrong = new Krossbooking({ ...LOGIN, password: "wrong" }, null);
    await fails(wrong.readDay(DAY), "login", "login: HTTP 404");
    assertEquals(fake.logins, 1);
  }));

Deno.test("a login that wants more than a password is not a wrong password", () =>
  visit(async (fake) => {
    const { account } = fake;
    const renewal = "it wants a new password or a second step first";
    const answers: [Record<string, unknown>, string][] = [
      [
        {
          "2fa": true,
          devices: [{ "2fa_type": "wa", "2fa_device": "secret" }],
        },
        "it asks for a code",
      ],
      [{ ...account, force: { password: true, tfa: false } }, renewal],
      [{ ...account, force: { password: false, tfa: true } }, renewal],
    ];
    for (const [answer, detail] of answers) {
      fake.account = answer;
      await fails(
        new Krossbooking(LOGIN, null).readDay(DAY),
        "refused",
        `login: ${detail}`,
      );
    }
    // Krossbooking's own 403 is not the one of its firewall.
    fake.trouble = () => Response.json({ error_code: 28 }, { status: 403 });
    await fails(
      new Krossbooking(LOGIN, null).readDay(DAY),
      "refused",
      `login: HTTP 403, ${renewal}`,
    );
  }));

Deno.test("a login that opens nothing: names for the developer, no values", () =>
  visit(async (fake) => {
    fake.trouble = ({ url }) =>
      url.pathname.startsWith("/admin")
        ? new Response(null, {
          status: 302,
          headers: { Location: "/rct/login" },
        })
        : undefined;
    await fails(
      new Krossbooking(LOGIN, null).readDay(DAY),
      "changed",
      "the login worked, but the cleaning page did not open " +
        "(sent to /rct/login, properties: 1, cookies: kb_session lang)",
    );
    assertEquals(fake.logins, 1);
  }));

Deno.test("says what kind of problem it is", () =>
  visit(async (fake) => {
    const answers: [Response, Problem, string][] = [
      [new Response("x", { status: 403 }), "blocked", "login: HTTP 403"],
      [
        Response.json({ error_code: 1020 }, { status: 403 }),
        "blocked",
        "login: HTTP 403",
      ],
      [
        new Response("x", { headers: { "cf-mitigated": "challenge" } }),
        "blocked",
        "login: HTTP 200",
      ],
      [new Response("x", { status: 503 }), "no-answer", "login: HTTP 503"],
      [new Response("x", { status: 429 }), "no-answer", "login: HTTP 429"],
      [
        Response.json({ error_code: 2, error_message: "mario" }, {
          status: 400,
        }),
        "refused",
        "login: HTTP 400, error 2",
      ],
      [new Response("x", { status: 401 }), "login", "login: HTTP 401"],
      [
        Response.json({ message: "mario", "a b": 1 }, { status: 400 }),
        "changed",
        "login: HTTP 400, fields: message",
      ],
      [new Response("<h1>x</h1>"), "changed", "login: HTTP 200, fields: none"],
      [new Response("null"), "changed", "login: HTTP 200, fields: none"],
    ];
    for (const [response, problem, detail] of answers) {
      fake.trouble = () => response;
      await fails(new Krossbooking(LOGIN, null).readDay(DAY), problem, detail);
    }
    fake.trouble = () => {
      throw new TypeError("connection reset by mario");
    };
    await fails(
      new Krossbooking(LOGIN, null).readDay(DAY),
      "no-answer",
      "login: no connection",
    );
    fake.trouble = () => {
      throw new DOMException("x", "TimeoutError");
    };
    await fails(
      new Krossbooking(LOGIN, null).readDay(DAY),
      "no-answer",
      "login: no answer in time",
    );
  }));

Deno.test("a changed page is no reason to log in again", () =>
  visit(async (fake) => {
    const first = new Krossbooking(LOGIN, null);
    await first.readDay(DAY);
    fake.page = fake.page.replace("4 rooms / 12 guests", "5 rooms / 12 guests");
    const page = "page: it says 5 check-outs and has 4";
    await fails(first.readDay(DAY), "changed", page);
    fake.trouble = () =>
      new Response(null, {
        status: 302,
        headers: { Location: "/admin/new?x=mario" },
      });
    await fails(first.readDay(DAY), "changed", "page: sent to /admin/new");
    fake.trouble = () => new Response("x".repeat(3_000_001));
    await fails(first.readDay(DAY), "changed", "the answer is too big");
    assertEquals(fake.logins, 1);
  }));

Deno.test("cookies are renewed and forgotten as the website says", () =>
  visit(async (fake, calls) => {
    const first = new Krossbooking(LOGIN, null);
    await first.readDay(DAY);
    fake.trouble = () => {
      const headers = new Headers();
      headers.append("Set-Cookie", "lang=; Max-Age=0");
      headers.append(
        "Set-Cookie",
        "old=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
      );
      headers.append(
        "Set-Cookie",
        "new=a=b; Expires=Fri, 01 Jan 2100 00:00:00 GMT",
      );
      return new Response(fake.page, { headers });
    };
    await first.readDay(DAY);
    await first.readDay(DAY);
    const cookies = calls.at(-1)?.headers.get("Cookie") ?? "";
    ok(/^kb_session=\w+; new=a=b$/.test(cookies), cookies);
  }));

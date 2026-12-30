import {
  deepStrictEqual as assertEquals,
  ok,
  rejects,
} from "node:assert/strict";
import { DatabaseError } from "../_shared/database.ts";
import type { Problem } from "../_shared/krossbooking.ts";
import { openLogin, sealLogin } from "../_shared/saved-login.ts";
import { openSafe } from "../_shared/seal.ts";
import { alertMessage, check, loginMessage } from "../phone-check/check.ts";
import { FakeKrossbooking, withWeb } from "./fake-web.ts";
import { FakePhone, VAPID } from "./phone.ts";

const safe = await openSafe(btoa("k".repeat(32)));
const DAY = "2026-12-25";
const NOTHING = { alerts: [], logins: [], phones: [], unseen: 0 };

/** A login in the database. `password`: typed by the owner. `session`: of the check before. */
async function saved(
  id: number,
  password = "right password",
  session: string | null = null,
) {
  const login = { hotelId: "demo-hotel", username: "mario", password };
  const sealed = await sealLogin(safe, login, session ?? "");
  return { id, ...login, ...sealed, ...(session === null && { session }) };
}

type Rpc = { name: string; args: Record<string, unknown> };

/** Runs a check with a database that gives these answers. */
async function run(
  answers: Record<string, unknown>,
  {
    fake = new FakeKrossbooking(),
    push = 201,
    refuses = "",
  }: { fake?: FakeKrossbooking; push?: number; refuses?: string } = {},
) {
  const rpc: Rpc[] = [];
  const pushed: Uint8Array[] = [];
  let result = "";
  await withWeb({
    "demo-hotel.krossbooking.com": fake.answer,
    "web.push.apple.com": ({ bytes }) => {
      pushed.push(bytes);
      return new Response(null, { status: push });
    },
  }, async () => {
    result = await check({
      database: <T>(name: string, args: Record<string, unknown> = {}) => {
        rpc.push({ name, args });
        return name === refuses
          ? Promise.reject(new DatabaseError(500, name))
          : Promise.resolve((answers[name] ?? null) as T);
      },
      token: "token",
      safe,
      vapid: VAPID,
    });
  });
  const saves = rpc.filter((r) => r.name === "phone_check_save").map((r) =>
    r.args
  );
  return { result, rpc, saves, pushed, fake };
}

Deno.test("does nothing when nothing is due", async () => {
  const { result, rpc, fake } = await run({ phone_check_begin: null });
  assertEquals(result, "Nothing is due");
  assertEquals(rpc, [{
    name: "phone_check_begin",
    args: { p_token: "token" },
  }]);
  assertEquals(fake.logins, 0);
});

Deno.test("saves what the page says, and the session for the next check", async () => {
  const login = await saved(7);
  const { result, saves, fake } = await run({
    phone_check_begin: { days: [DAY], logins: [login] },
    phone_news_take: NOTHING,
  });
  assertEquals(result, "1 logins checked, 0 messages sent");
  const [{ p_session, p_pages, ...rest }] = saves;
  assertEquals(rest, {
    p_token: "token",
    p_login: 7,
    p_password: login.password,
    p_problem: null,
    p_detail: null,
  });
  const pages = p_pages as { day: string; rooms: { name: string }[] }[];
  assertEquals(pages.map((p) => [p.day, p.rooms.length]), [[DAY, 4]]);
  const { session } = await openLogin(safe, {
    ...login,
    session: p_session as string,
  });
  ok([...fake.sessions].some((id) => session?.includes(id)));
});

Deno.test("the developer sees when a session does not last until the next check", async () => {
  const fake = new FakeKrossbooking();
  const session = JSON.stringify([["kb_session", "one"]]);
  const answers = {
    phone_check_begin: {
      days: [DAY],
      logins: [await saved(1, "right password", session)],
    },
    phone_news_take: NOTHING,
  };
  const details = async () =>
    (await run(answers, { fake })).saves.map((s) => [s.p_problem, s.p_detail]);
  assertEquals(await details(), [[null, "it had to log in again"]]);
  fake.sessions.add("one");
  assertEquals(await details(), [[null, null]]);
  assertEquals(fake.logins, 1);
});

Deno.test("one broken login does not stop the others", async () => {
  const { saves } = await run({
    phone_check_begin: {
      days: [DAY],
      logins: [await saved(1, "wrong password"), await saved(2)],
    },
    phone_news_take: NOTHING,
  });
  const byId = saves.toSorted((a, b) => Number(a.p_login) - Number(b.p_login));
  assertEquals(
    byId.map((s) => [s.p_problem, s.p_detail, s.p_session === null]),
    [["login", "login: HTTP 404", true], [null, null, false]],
  );
  assertEquals(byId[0].p_pages, []);
});

Deno.test("a login that was sealed with another key has to be typed again", async () => {
  const other = await openSafe(btoa("x".repeat(32)));
  const login = { hotelId: "demo-hotel", username: "mario", password: "p" };
  const { saves, fake } = await run({
    phone_check_begin: {
      days: [DAY],
      logins: [{ id: 1, ...login, ...await sealLogin(other, login, "[]") }],
    },
    phone_news_take: NOTHING,
  });
  assertEquals([saves[0].p_problem, fake.logins], ["login", 0]);
});

Deno.test("a mistake of this program is not a wrong password", async () => {
  const login = { hotelId: "demo-hotel", username: "mario", password: "p" };
  const sealed = await sealLogin(safe, login, "not the cookies: secret");
  const { saves } = await run({
    phone_check_begin: {
      days: [DAY],
      logins: [{ id: 1, ...login, ...sealed }],
    },
    phone_news_take: NOTHING,
  });
  assertEquals(
    [saves[0].p_problem, saves[0].p_detail],
    ["changed", "a mistake in ArkaTasks: SyntaxError"],
  );
});

Deno.test("the page of today counts, also when tomorrow's is not there", async () => {
  const fake = new FakeKrossbooking();
  fake.trouble = ({ url }) =>
    url.searchParams.get("data") === "26/12/2026"
      ? new Response(null, { status: 503 })
      : undefined;
  const { saves } = await run({
    phone_check_begin: { days: [DAY, "2026-12-26"], logins: [await saved(1)] },
    phone_news_take: NOTHING,
  }, { fake });
  const [{ p_problem, p_detail, p_pages }] = saves;
  assertEquals([p_problem, p_detail], [null, "page: HTTP 503"]);
  assertEquals((p_pages as unknown[]).length, 1);
});

const ALERT = { id: 5, place: "Casa Uno", time: "15:00" };
const BROKEN = {
  id: 3,
  hotel: "Hotel Demo",
  problem: "login",
  since: "09:00",
} as const;

Deno.test("sends each message to every phone", async () => {
  const phones = [new FakePhone("one"), new FakePhone("two")];
  const { result, rpc, pushed } = await run({
    phone_check_begin: { days: [DAY], logins: [] },
    phone_news_take: {
      alerts: [ALERT],
      logins: [BROKEN],
      phones: phones.map((p) => p.address),
      unseen: 2,
    },
  });
  assertEquals(result, "0 logins checked, 2 messages sent");
  assertEquals(pushed.length, 4);
  assertEquals(phones[0].read(pushed[0]), {
    title: "🔴 New check-in today",
    body: "Casa Uno: guests come at 15:00.",
    tag: "alert-5",
    unseen: 2,
  });
  assertEquals(phones[1].read(pushed[3]).title, "🔴 No alerts from Hotel Demo");
  assertEquals(rpc.at(-1), {
    name: "phone_news_done",
    args: { p_token: "token", p_alerts: [5], p_logins: [3], p_gone: [] },
  });
});

Deno.test("what did not arrive is not done, and a phone that is gone is told", async () => {
  const phones = [new FakePhone().address];
  const answers = {
    phone_check_begin: { days: [DAY], logins: [] },
    phone_news_take: {
      alerts: [ALERT, { ...ALERT, id: 6 }],
      logins: [],
      phones,
      unseen: 2,
    },
  };
  const failed = await run(answers, { push: 400 });
  assertEquals(failed.rpc.at(-1)?.name, "phone_news_take");
  const gone = await run(answers, { push: 410 });
  assertEquals(gone.pushed.length, 1, "it is not asked twice");
  assertEquals(gone.rpc.at(-1)?.args, {
    p_token: "token",
    p_alerts: [],
    p_logins: [],
    p_gone: [phones[0].endpoint],
  });
});

Deno.test("a result that is lost is an error, after the messages were sent", async () => {
  const phone = new FakePhone();
  const answers = {
    phone_check_begin: { days: [DAY], logins: [await saved(1)] },
    phone_news_take: {
      alerts: [ALERT],
      logins: [],
      phones: [phone.address],
      unseen: 1,
    },
  };
  await rejects(run(answers, { refuses: "phone_check_save" }), /1 results/);
  await rejects(run(answers, { refuses: "phone_check_begin" }), DatabaseError);
});

Deno.test("says what is known, in words for the owner", () => {
  assertEquals(
    alertMessage({ ...ALERT, time: null }, 1).body,
    "Casa Uno: guests come today. The time is not known.",
  );
  const body = (problem: Problem) =>
    loginMessage({ ...BROKEN, problem }, 0).body;
  ok(body("login").includes("type it again"));
  ok(body("refused").includes("Log in there yourself"));
  ok(body("blocked").includes("tomorrow at 8:00"));
  ok(body("no-answer").includes("since 09:00"));
  ok(body("changed").includes("Tell your developer"));
});

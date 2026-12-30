/** Takes the place of the internet: `fetch` answers from here. Nothing leaves the computer. */

export type Call = {
  url: URL;
  method: string;
  headers: Headers;
  bytes: Uint8Array;
  body: string;
};

type Answer = (call: Call) => Response | Promise<Response>;

/** Runs `test` while every address of `web` answers. All other addresses fail. */
export async function withWeb(
  web: Record<string, Answer>,
  test: (calls: Call[]) => Promise<void>,
): Promise<void> {
  const calls: Call[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input as string, init);
    const url = new URL(request.url);
    const bytes = await request.bytes();
    const call = {
      url,
      method: request.method,
      headers: request.headers,
      bytes,
      body: new TextDecoder().decode(bytes),
    };
    calls.push(call);
    const answer = web[url.hostname];
    if (!answer) throw new TypeError(`no such address: ${url.hostname}`);
    return await answer(call);
  };
  try {
    await test(calls);
  } finally {
    globalThis.fetch = real;
  }
}

const PAGE = Deno.readTextFileSync(
  new URL(
    "../../../desktop/src-tauri/fixtures/cleaning-page-2026-12-25.html",
    import.meta.url,
  ),
);

/**
 * Krossbooking with one hotel, `demo-hotel`. It answers like the real one, with invented values.
 * A test changes what is wrong with it.
 */
export class FakeKrossbooking {
  password = "right password";
  /** The cookies of the logins that are good. */
  sessions = new Set<string>();
  logins = 0;
  /** What a good login gives, besides the cookies */
  account: Record<string, unknown> = {
    username: "mario",
    name: "Mario Secret",
    properties: [{ id_property: 1, name: "Secret Hotel" }],
    current_id_property: 1,
    sec: "secret-token",
    force: { password: false, tfa: false },
    hotel_id: "demo-hotel",
  };
  page = PAGE;
  /** Answers instead of everything else. */
  trouble: ((call: Call) => Response | undefined) | null = null;

  answer = (call: Call): Response => {
    const broken = this.trouble?.(call);
    if (broken) return broken;
    const { pathname } = call.url;
    if (pathname === "/api/v6/auth/login") return this.#logIn(call);
    const session = /kb_session=(\w+)/.exec(call.headers.get("Cookie") ?? "");
    if (!session || !this.sessions.has(session[1])) {
      const query = new URLSearchParams({ redirect: pathname });
      return new Response(null, {
        status: 301,
        headers: { Location: `https://${call.url.host}/login?${query}` },
      });
    }
    return new Response(this.page);
  };

  #logIn({ body }: Call): Response {
    this.logins += 1;
    const { hotel_id, username, password } = JSON.parse(body);
    if (
      hotel_id !== "demo-hotel" || username !== "mario" ||
      password !== this.password
    ) {
      return Response.json(
        { error_code: 5, error_message: "Authentication failed" },
        { status: 404 },
      );
    }
    const session = crypto.randomUUID().replaceAll("-", "");
    this.sessions.add(session);
    const headers = new Headers();
    headers.append("Set-Cookie", `kb_session=${session}; Path=/; HttpOnly`);
    headers.append("Set-Cookie", "lang=en; Max-Age=3600");
    return Response.json({ data: this.account }, { headers });
  }
}

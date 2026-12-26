// The part of Supabase that the app uses, on 127.0.0.1: Google sign-in with PKCE, and the
// database API. Tables, row rules and functions are the real ones from schema.sql.
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";

export const PUBLISHABLE_KEY = "sb_publishable_example_key_000000";
const SECRET = "test-only-secret";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};
const OPERATORS = { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" };

const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const sign = (text) =>
  createHmac("sha256", SECRET).update(text).digest("base64url");

function makeToken(email) {
  const claims = {
    sub: "00000000-0000-4000-8000-000000000001",
    aud: "authenticated",
    role: "authenticated",
    email,
    exp: Math.floor(Date.now() / 1000) + 3600,
    app_metadata: { provider: "google", providers: ["google"] },
  };
  const head = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
  return `${head}.${sign(head)}`;
}

function readToken(header) {
  const [head, body, signature] = (header ?? "")
    .replace(/^Bearer /, "")
    .split(".");
  if (!signature || sign(`${head}.${body}`) !== signature) return null;
  const claims = JSON.parse(Buffer.from(body, "base64url").toString());
  return claims.exp * 1000 > Date.now() ? claims : null;
}

/** Only plain names get into the SQL text. Values are always psql variables. */
const name = (text) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(text)) throw new Error(`bad name: ${text}`);
  return text;
};

export class FakeSupabase {
  /** Who Google signs in next. Null: the user cancels. */
  email = "owner@example.com";
  /** Every request body, to prove what never leaves the computer. */
  bodies = [];
  /** Where the app wanted the browser to come back to. */
  redirects = [];
  /** No answer at all, as without the internet. */
  isGone = false;
  #challenges = new Map();

  constructor(database) {
    this.database = database;
    this.server = createServer((req, res) => {
      if (this.isGone) return req.socket.destroy();
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString();
        this.bodies.push(body);
        let reply;
        try {
          reply = this.#answer(req, new URL(req.url, "http://x"), body);
        } catch (error) {
          console.error("fake Supabase:", req.method, req.url, error);
          reply = { status: 500, json: { message: String(error) } };
        }
        res.writeHead(reply.status, {
          ...CORS,
          "content-type": "application/json",
          ...reply.headers,
        });
        res.end(reply.json === undefined ? "" : JSON.stringify(reply.json));
      });
    });
  }

  async start() {
    await new Promise((done) => this.server.listen(0, "127.0.0.1", done));
    this.url = `http://127.0.0.1:${this.server.address().port}`;
  }

  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  #answer(req, url, body) {
    if (req.method === "OPTIONS") return { status: 204 };
    const path = url.pathname;
    if (path === "/auth/v1/authorize") return this.#authorize(url);
    if (path === "/auth/v1/token") return this.#token(url, JSON.parse(body));
    if (path === "/auth/v1/logout") return { status: 204 };
    if (path === "/auth/v1/user") {
      const claims = readToken(req.headers.authorization);
      return claims
        ? { status: 200, json: this.#user(claims.email) }
        : { status: 401, json: { message: "no session" } };
    }
    if (!path.startsWith("/rest/v1/"))
      return { status: 404, json: { message: path } };
    if (req.headers.apikey !== PUBLISHABLE_KEY)
      return { status: 401, json: { message: "no api key" } };
    return this.#database(req, url, path.slice("/rest/v1/".length), body);
  }

  // ------------------------------------------------------------ sign-in

  #user = (email) => ({
    id: "00000000-0000-4000-8000-000000000001",
    aud: "authenticated",
    role: "authenticated",
    email,
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  });

  #authorize(url) {
    const back = new URL(url.searchParams.get("redirect_to"));
    this.redirects.push(back.href);
    if (this.email) {
      const code = randomUUID();
      this.#challenges.set(code, {
        challenge: url.searchParams.get("code_challenge"),
        email: this.email,
      });
      back.searchParams.set("code", code);
    } else {
      back.searchParams.set("error", "access_denied");
      back.searchParams.set("error_description", "The user cancelled");
    }
    return { status: 302, headers: { location: back.href } };
  }

  #token(url, body) {
    let email = this.email;
    if (url.searchParams.get("grant_type") === "pkce") {
      const saved = this.#challenges.get(body.auth_code);
      this.#challenges.delete(body.auth_code);
      const hash = createHash("sha256")
        .update(body.code_verifier)
        .digest("base64url");
      if (!saved || saved.challenge !== hash)
        return {
          status: 400,
          json: { error_code: "bad_code_verifier", msg: "bad code" },
        };
      email = saved.email;
    }
    return {
      status: 200,
      json: {
        access_token: makeToken(email),
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: randomUUID(),
        user: this.#user(email),
      },
    };
  }

  // ------------------------------------------------------------ database API

  #database(req, url, target, body) {
    const claims = readToken(req.headers.authorization);
    const run = (text, values) =>
      this.database.request(
        claims ? "authenticated" : "anon",
        claims,
        text,
        values,
      );
    const result = target.startsWith("rpc/")
      ? this.#call(run, name(target.slice(4)), body)
      : this.#table(run, req, url, name(target), body);
    if (!result.ok) {
      const status =
        result.code === "42501" ? 403 : result.code === "42P01" ? 404 : 400;
      return { status, json: { code: result.code, message: result.message } };
    }
    if (result.text === "") return { status: 204 };
    const json = JSON.parse(result.text);
    if (!/vnd\.pgrst\.object/.test(req.headers.accept ?? ""))
      return { status: 200, json };
    return json.length === 1
      ? { status: 200, json: json[0] }
      : {
          status: 406,
          json: { code: "PGRST116", message: `${json.length} rows` },
        };
  }

  #call(run, fn, body) {
    const args = Object.entries(JSON.parse(body || "{}")).filter(
      ([, v]) => v !== null,
    );
    const values = Object.fromEntries(
      args.map(([k, v]) => [
        name(k),
        typeof v === "object" ? JSON.stringify(v) : String(v),
      ]),
    );
    const call = `public.${fn}(${args.map(([k]) => `${k} => :'${k}'`).join(", ")})`;
    const kind = this.database.sql(
      `SELECT CASE WHEN proretset THEN 'rows' WHEN prorettype = 'void'::regtype THEN 'void' ELSE 'one' END
       FROM pg_proc WHERE oid = to_regproc('public.${fn}')`,
    );
    if (kind === "rows")
      return run(`SELECT coalesce(json_agg(r), '[]') FROM ${call} r;`, values);
    if (kind === "void") return run(`SELECT ${call} \\gset`, values);
    return run(`SELECT to_json(${call});`, values);
  }

  #table(run, req, url, table, body) {
    const values = {};
    const where = [];
    for (const [key, value] of url.searchParams) {
      if (
        [
          "select",
          "order",
          "limit",
          "offset",
          "on_conflict",
          "columns",
        ].includes(key)
      )
        continue;
      const [, operator, operand] = /^(\w+)\.(.*)$/.exec(value) ?? [];
      const column = name(key);
      values[`w_${column}`] = operand;
      if (operator === "is") where.push(`${column} IS ${name(operand)}`);
      else if (operator === "in") {
        values[`w_${column}`] = operand.slice(1, -1);
        where.push(
          `${column}::text = ANY (string_to_array(:'w_${column}', ','))`,
        );
      } else if (OPERATORS[operator])
        where.push(`${column} ${OPERATORS[operator]} :'w_${column}'`);
      else throw new Error(`operator not supported here: ${value}`);
    }
    const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
    if (req.method === "GET") {
      const select = url.searchParams.get("select") ?? "*";
      const columns =
        select === "*" ? "*" : select.split(",").map((c) => name(c.trim()));
      const order = (url.searchParams.get("order") ?? "")
        .split(",")
        .filter(Boolean)
        .map((o) => {
          const [column, direction] = o.split(".");
          return `${name(column)} ${direction === "desc" ? "DESC" : "ASC"}`;
        });
      const limit = Number(url.searchParams.get("limit")) || 0;
      const offset = Number(url.searchParams.get("offset")) || 0;
      return run(
        `SELECT coalesce(json_agg(r), '[]') FROM (SELECT ${columns} FROM public.${table} ${filter}
         ${order.length ? `ORDER BY ${order}` : ""} ${limit ? `LIMIT ${limit}` : ""} OFFSET ${offset}) r;`,
        values,
      );
    }
    if (req.method === "DELETE")
      return run(`DELETE FROM public.${table} ${filter};`, values);
    if (req.method !== "POST")
      throw new Error(`not supported here: ${req.method}`);
    const rows = [JSON.parse(body)].flat();
    const columns = Object.keys(rows[0]).map(name);
    const key = name(url.searchParams.get("on_conflict") ?? "id");
    const merge = /merge-duplicates/.test(req.headers.prefer ?? "")
      ? `ON CONFLICT (${key}) DO UPDATE SET ${columns.map((c) => `${c} = EXCLUDED.${c}`)}`
      : "";
    values.rows = JSON.stringify(rows);
    return run(
      `INSERT INTO public.${table} (${columns}) SELECT ${columns}
       FROM json_populate_recordset(NULL::public.${table}, :'rows') ${merge};`,
      values,
    );
  }
}

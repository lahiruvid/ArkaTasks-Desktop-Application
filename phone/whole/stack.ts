/**
 * Everything together: the real database with its timer, Supabase's real API server, the real
 * functions, and the internet of `web.ts`. Only Krossbooking, Google and Apple are not real.
 */

import { spawn, type ChildProcess } from "node:child_process";
import {
  createDecipheriv,
  createECDH,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { makeSecrets } from "../setup.mjs";
import { Database } from "./database";
import { FakeKrossbooking } from "./krossbooking";
import {
  APPLE,
  FakeAuth,
  forward,
  HOTEL,
  JWT_SECRET,
  makeCertificates,
  PROJECT,
  Web,
  type Request,
} from "./web";

const FUNCTIONS = fileURLToPath(
  new URL("../../supabase/functions/", import.meta.url)
);
export const API_KEY = "sb_publishable_only_for_this_test";

export type Message = {
  title: string;
  body: string;
  tag: string;
  unseen: number;
};

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        done(typeof address === "object" && address ? address.port : 0)
      );
    });
  });

/** The owner's phone, as Apple knows it. It reads a message the way a real one does (RFC 8291). */
class Phone {
  readonly #ecdh = createECDH("prime256v1");
  readonly #auth = randomBytes(16);
  readonly endpoint = `https://${APPLE}/the-owner`;
  readonly p256dh = this.#ecdh.generateKeys("base64url");
  readonly auth = this.#auth.toString("base64url");
  readonly messages: Message[] = [];

  receive = ({ body }: Request) => {
    const salt = body.subarray(0, 16);
    const keyEnd = 21 + (body[20] ?? 0);
    const sender = body.subarray(21, keyEnd);
    const info = Buffer.concat([
      Buffer.from("WebPush: info\0"),
      this.#ecdh.getPublicKey(),
      sender,
    ]);
    const ikm = Buffer.from(
      hkdfSync("sha256", this.#ecdh.computeSecret(sender), this.#auth, info, 32)
    );
    const part = (name: string, size: number) =>
      Buffer.from(
        hkdfSync(
          "sha256",
          ikm,
          salt,
          Buffer.from(`Content-Encoding: ${name}\0`),
          size
        )
      );
    const data = body.subarray(keyEnd);
    const decipher = createDecipheriv(
      "aes-128-gcm",
      part("aes128gcm", 16),
      part("nonce", 12)
    );
    decipher.setAuthTag(data.subarray(-16));
    const text = Buffer.concat([
      decipher.update(data.subarray(0, -16)),
      decipher.final(),
    ]);
    this.messages.push(
      JSON.parse(text.subarray(0, text.lastIndexOf(2)).toString()) as Message
    );
    return { status: 201 };
  };
}

export class Stack {
  readonly krossbooking = new FakeKrossbooking();
  readonly google = new FakeAuth();
  readonly phone = new Phone();
  readonly secrets = makeSecrets("developer@example.com");
  readonly web = new Web();
  /** What the functions wrote into their log */
  log = "";
  #folder = "";
  database = new Database(0, "");
  /** How often the function of the timer was called */
  calls = 0;
  #programs: ChildProcess[] = [];

  async start(): Promise<void> {
    this.#folder = mkdtempSync(`${tmpdir()}/arkatasks-`);
    // Postgres runs as another person, when this test is run by root.
    chmodSync(this.#folder, 0o755);
    this.database = new Database(await freePort(), `${this.#folder}/database`);
    await this.database.start();
    const [api, phone, check] = [
      await freePort(),
      await freePort(),
      await freePort(),
    ];
    const { authority, ...certificate } = makeCertificates(this.#folder);
    await this.web.start(
      {
        [PROJECT]: (request) => {
          const { pathname, search } = request.url;
          if (pathname.startsWith("/rest/v1/"))
            return forward(
              api,
              pathname.slice("/rest/v1".length) + search,
              request
            );
          if (pathname.startsWith("/auth/v1/"))
            return this.google.answer(request);
          if (pathname === "/functions/v1/phone")
            return forward(phone, "/phone", request);
          this.calls += 1;
          return forward(check, "/phone-check", request);
        },
        [HOTEL]: (request) => this.krossbooking.answer(request),
        [APPLE]: this.phone.receive,
      },
      certificate
    );
    // The clock of the database, on the real day. The tests set it.
    this.database.sql(`
      CREATE TABLE public.test_clock (now TIMESTAMPTZ NOT NULL);
      INSERT INTO public.test_clock VALUES (NOW());
      INSERT INTO public.access_allowlist (email, role, display_name)
        VALUES ('owner@example.com', 'admin', 'Owner');`);
    this.database.setUp(
      this.secrets.PHONE_CHECK_TOKEN,
      `http://127.0.0.1:${this.web.gatewayPort}/functions/v1/phone-check`
    );
    this.database.sql(`
      CREATE OR REPLACE FUNCTION app_private.phone_now() RETURNS TIMESTAMPTZ
      LANGUAGE sql STABLE SET search_path = '' AS 'SELECT now FROM public.test_clock';`);

    this.#run(process.env.POSTGREST ?? "postgrest", [], {
      PGRST_DB_URI: this.database.address,
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: JWT_SECRET,
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_SERVER_PORT: String(api),
    });
    for (const [name, port] of [
      ["phone", phone],
      ["phone-check", check],
    ] as const)
      this.#run(
        process.env.DENO ?? "deno",
        ["run", "--allow-net", "--allow-env", `${FUNCTIONS}${name}/index.ts`],
        {
          ...this.secrets,
          SUPABASE_URL: `https://${PROJECT}`,
          SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: API_KEY }),
          DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${port}`,
          DENO_CERT: authority,
          HTTPS_PROXY: `http://127.0.0.1:${this.web.proxyPort}`,
        }
      );
    for (const port of [api, phone, check]) await this.#waitFor(port);
  }

  #run(command: string, args: string[], env: Record<string, string>): void {
    const { PATH = "", HOME = "", DENO_DIR } = process.env;
    const program = spawn(command, args, {
      env: { PATH, HOME, ...(DENO_DIR && { DENO_DIR }), ...env },
    });
    for (const output of [program.stdout, program.stderr])
      output.on("data", (part: Buffer) => (this.log += part.toString()));
    this.#programs.push(program);
  }

  async #waitFor(port: number): Promise<void> {
    for (let n = 0; n < 300; n++) {
      const isUp = await fetch(`http://127.0.0.1:${port}/`, {
        method: "OPTIONS",
      }).then(
        () => true,
        () => false
      );
      if (isUp) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error(`A program did not start:\n${this.log}`);
  }

  /** `day`: 0 is today, 1 is tomorrow. */
  setClock(time: string, day = 0): void {
    this.database.sql(`UPDATE public.test_clock SET now =
      ((NOW() AT TIME ZONE 'Europe/Rome')::date + ${day} + TIME '${time}') AT TIME ZONE 'Europe/Rome'`);
  }

  /** What pg_cron does every 15 minutes, at this time. Returns the new messages on the phone. */
  async tick(time: string, day = 0): Promise<string[]> {
    this.setClock(time, day);
    const before = this.phone.messages.length;
    const lastCall = () =>
      this.database.sql(
        "SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM net.http_request_queue_id_seq"
      );
    const earlier = lastCall();
    this.database.sql(
      this.database.sql(
        "SELECT command FROM cron.job WHERE jobname = 'arkatasks-phone-check'"
      )
    );
    const call = lastCall();
    // Outside of the working day nothing is called.
    if (call === earlier) return [];
    for (let n = 0; n < 300; n++) {
      const answer = this.database.sql(
        `SELECT COALESCE(status_code::text, error_msg) FROM net._http_response WHERE id = ${call}`
      );
      if (answer === "204")
        return this.phone.messages
          .slice(before)
          .map((m) => `${m.title} | ${m.body}`);
      if (answer) throw new Error(`The check failed: ${answer}\n${this.log}`);
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error(`The check did not end\n${this.log}`);
  }

  async stop(): Promise<void> {
    for (const program of this.#programs) program.kill();
    this.web.stop();
    await this.database.stop();
    rmSync(this.#folder, { recursive: true, force: true });
  }
}

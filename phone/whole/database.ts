/** A Postgres server of its own, set up like Supabase: with the timer and the web calls. */

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { setupSql } from "../setup.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const PG_BIN = process.env.PG_BIN ?? "/usr/lib/postgresql/16/bin";

/** Postgres refuses to run as root. */
const asPostgres = (command: string, args: string[]): [string, string[]] =>
  process.getuid?.() === 0
    ? [
        "setpriv",
        [
          "--reuid=postgres",
          "--regid=postgres",
          "--clear-groups",
          command,
          ...args,
        ],
      ]
    : [command, args];

export class Database {
  #server: ChildProcess | null = null;

  constructor(
    readonly port: number,
    readonly folder: string
  ) {}

  get address(): string {
    return `postgres://authenticator@127.0.0.1:${this.port}/postgres`;
  }

  async start(): Promise<void> {
    mkdirSync(this.folder);
    if (process.getuid?.() === 0)
      execFileSync("chown", ["postgres", this.folder]);
    const data = `${this.folder}/data`;
    execFileSync(
      ...asPostgres(`${PG_BIN}/initdb`, [
        "-D",
        data,
        "-U",
        "postgres",
        "-A",
        "trust",
        "-E",
        "UTF8",
        "--locale=C.UTF-8",
      ])
    );
    appendFileSync(
      `${data}/postgresql.conf`,
      `
port = ${this.port}
unix_socket_directories = '${this.folder}'
shared_preload_libraries = 'pg_cron,pg_net'
cron.use_background_workers = on
timezone = 'UTC'
`
    );
    this.#server = spawn(...asPostgres(`${PG_BIN}/postgres`, ["-D", data]), {
      stdio: ["ignore", "ignore", "ignore"],
    });
    for (let n = 0; ; n++) {
      try {
        this.sql("SELECT 1");
        break;
      } catch (e) {
        if (n > 100) throw e;
        await new Promise((done) => setTimeout(done, 100));
      }
    }
    this.sql(`
      CREATE SCHEMA extensions;
      CREATE ROLE authenticator LOGIN NOINHERIT;
    `);
    this.#run(["-f", `${REPO}supabase/tests/stubs.sql`]);
    this.#run(["-f", `${REPO}supabase/schema.sql`]);
    this.sql("GRANT anon, authenticated TO authenticator");
  }

  /** What the developer runs in the SQL Editor of Supabase. */
  setUp(token: string, functionUrl: string): void {
    this.sql(setupSql(token, functionUrl));
  }

  /** As the owner of the database. */
  sql(text: string): string {
    return this.#run(["-At"], text).trim();
  }

  json<T>(text: string): T {
    return JSON.parse(this.sql(text)) as T;
  }

  /** Everything that is in it, as text. */
  dump(): string {
    return execFileSync(`${PG_BIN}/pg_dump`, this.#login, {
      encoding: "utf8",
      maxBuffer: 1e9,
    });
  }

  get #login(): string[] {
    return [
      "-h",
      "127.0.0.1",
      "-p",
      String(this.port),
      "-U",
      "postgres",
      "postgres",
    ];
  }

  #run(args: string[], input = ""): string {
    return execFileSync(
      `${PG_BIN}/psql`,
      ["-X", "-q", "-v", "ON_ERROR_STOP=1", ...args, ...this.#login],
      {
        input,
        encoding: "utf8",
        env: { ...process.env, PGOPTIONS: "--client-min-messages=warning" },
        stdio: ["pipe", "pipe", "pipe"],
        maxBuffer: 1e9,
      }
    );
  }

  async stop(): Promise<void> {
    const server = this.#server;
    if (!server) return;
    const isGone = new Promise((done) => server.on("exit", done));
    server.kill("SIGINT");
    await isGone;
  }
}

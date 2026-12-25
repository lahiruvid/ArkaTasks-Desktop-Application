// A throwaway Postgres database with the real supabase/schema.sql. Uses the usual PG*
// variables. Never point it at a real Supabase project.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const env = {
  ...process.env,
  PGOPTIONS: "--client-min-messages=warning",
  // On Windows psql would use the code page of the computer.
  PGCLIENTENCODING: "UTF8",
};

const psql = (db, args, input) =>
  execFileSync(
    "psql",
    ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", db, ...args],
    { input, encoding: "utf8", env, stdio: ["pipe", "pipe", "pipe"] },
  ).trim();

export class Database {
  constructor(name = `arkatasks_e2e_${process.pid}`) {
    this.name = name;
    execFileSync("createdb", [name], { env });
    psql(name, ["-f", `${repo}supabase/tests/stubs.sql`]);
    psql(name, ["-f", `${repo}supabase/schema.sql`]);
  }

  /** As the database owner, for setup and checks. */
  sql(text) {
    return psql(this.name, [], text);
  }

  /** As Supabase runs a request: in one transaction, with the caller's role and claims. */
  request(role, claims, text, values = {}) {
    const vars = Object.entries({
      claims: JSON.stringify(claims ?? {}),
      ...values,
    });
    const script = [
      "\\set VERBOSITY verbose",
      "BEGIN;",
      // \\gset: the result goes into a variable and not into the answer.
      "SELECT set_config('request.jwt.claims', :'claims', true) AS set \\gset",
      `SET LOCAL ROLE ${role};`,
      text,
      "COMMIT;",
    ].join("\n");
    const args = vars.flatMap(([k, v]) => ["-v", `${k}=${v}`]);
    try {
      return { ok: true, text: psql(this.name, args, script) };
    } catch (error) {
      const found = /ERROR:\s+(\w{5}): (.*)/.exec(String(error.stderr));
      if (!found) throw error;
      return { ok: false, code: found[1], message: found[2] };
    }
  }

  drop() {
    execFileSync("dropdb", ["--if-exists", "--force", this.name], { env });
  }
}

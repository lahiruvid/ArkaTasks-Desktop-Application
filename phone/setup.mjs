// @ts-check
/**
 * Prepares Supabase for the phone page: `npm run setup`. It makes the keys, puts them into
 * Supabase and deploys the two functions. After it, one SQL file has to be run by hand.
 * It can run again at any time, for example for a new version: keys that are there stay.
 */

import { spawnSync } from "node:child_process";
import { createECDH, createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

/** The folder that has `phone/` and `supabase/`. */
const HOME = fileURLToPath(new URL("..", import.meta.url));
const SECRETS_FILE = "supabase/phone-secrets.env";
const SQL_FILE = "supabase/phone-setup.sql";
const CLI = "npx --yes supabase@3.8.0";

/** @param {string} name */
const read = (name) => readFileSync(`${HOME}/${name}`, "utf8");

/**
 * The secrets of the functions. Nobody has to see or remember them.
 * @param {string} email Apple and Google want to know whom to ask about the messages.
 */
export function makeSecrets(email) {
  // The two keys that a phone knows the sender by (VAPID).
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  return {
    VAPID_PUBLIC_KEY: pair.getPublicKey("base64url"),
    VAPID_PRIVATE_KEY: Buffer.concat([
      Buffer.alloc(32 - pair.getPrivateKey().length),
      pair.getPrivateKey(),
    ]).toString("base64url"),
    VAPID_SUBJECT: `mailto:${email}`,
    // Encrypts the Krossbooking passwords. Another one makes the saved passwords useless.
    PHONE_SEAL_KEY: randomBytes(32).toString("base64"),
    // The database knows the check by it.
    PHONE_CHECK_TOKEN: randomBytes(32).toString("base64url"),
  };
}

/**
 * Everything that the database needs, in one file: tables and functions, the fingerprint of the
 * token, and the timer. It has no secrets.
 * @param {string} token
 * @param {string} functionUrl
 */
export function setupSql(token, functionUrl) {
  const fingerprint = createHash("sha256").update(token).digest("hex");
  return [
    read("supabase/migrations/20261230_phone_page.sql"),
    `UPDATE app_private.phone_worker SET token_sha256 = '${fingerprint}' WHERE id = 1;\n`,
    read("supabase/phone_timer.sql").replace("__FUNCTION_URL__", functionUrl),
  ].join("\n");
}

/** @param {string} text */
function stop(text) {
  console.error(`\n${text}`);
  process.exit(1);
}

function readProject() {
  if (!existsSync(`${HOME}/phone/.env`))
    stop("Copy .env.example to .env and fill it in first.");
  const { VITE_SUPABASE_URL: url = "" } = parseEnv(read("phone/.env"));
  const [, ref] = /^https:\/\/([a-z]{20})\.supabase\.co\/?$/.exec(url) ?? [];
  if (!ref) stop("VITE_SUPABASE_URL in .env is not the address of a project.");
  return ref;
}

async function readOrMakeSecrets() {
  if (existsSync(`${HOME}/${SECRETS_FILE}`)) {
    console.log(`Keys: the ones in ${SECRETS_FILE}`);
    return parseEnv(read(SECRETS_FILE));
  }
  const questions = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const email = await questions.question(
    "Your email address (Apple wants one for the alerts): "
  );
  questions.close();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email.trim()))
    stop("This is no email address.");
  const secrets = makeSecrets(email.trim());
  const lines = Object.entries(secrets).map(([name, v]) => `${name}=${v}`);
  writeFileSync(
    `${HOME}/${SECRETS_FILE}`,
    `# Secret. Do not share or commit this file, and keep a copy of it.\n${lines.join("\n")}\n`,
    { mode: 0o600 }
  );
  console.log(
    `Keys: made, in ${SECRETS_FILE}. Keep this file, and keep it secret.`
  );
  return secrets;
}

/** @param {string} command */
function run(command) {
  console.log(`\n> ${CLI} ${command}`);
  // In one text, because Windows starts npx only through a shell.
  const { status } = spawnSync(`${CLI} ${command}`, {
    cwd: HOME,
    shell: true,
    stdio: "inherit",
  });
  return status === 0;
}

async function main() {
  const project = readProject();
  const secrets = await readOrMakeSecrets();
  const address = `https://${project}.supabase.co/functions/v1/phone-check`;
  writeFileSync(
    `${HOME}/${SQL_FILE}`,
    setupSql(secrets.PHONE_CHECK_TOKEN ?? "", address)
  );
  const isDone =
    (run("projects list") || run("login")) &&
    run(`secrets set --yes --env-file ${SECRETS_FILE} --remote=${project}`) &&
    run(
      `functions deploy phone phone-check --yes --use-api --no-verify-jwt --remote=${project}`
    );
  if (!isDone)
    stop("That did not work. Read the message above and run it again.");
  console.log(
    `\nDone. Now open Supabase, SQL Editor, paste the whole file ${SQL_FILE} and press Run.`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();

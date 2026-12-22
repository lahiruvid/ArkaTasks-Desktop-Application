// Writes latest.json, the file the installed apps read to find a new version, next to the
// installer. Usage: node scripts/latest-json.mjs <folder with the installer and its .sig>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const folder = process.argv[2];
if (!folder) throw new Error("Give the folder of the installer.");

const only = (ending) => {
  const names = readdirSync(folder).filter((name) => name.endsWith(ending));
  if (names.length !== 1)
    throw new Error(`Expected one *${ending} file, found ${names.length}.`);
  return names[0];
};

const installer = only("-setup.exe");
const signature = readFileSync(join(folder, only("-setup.exe.sig")), "utf8");
const version = /_(\d+\.\d+\.\d+)_/.exec(installer)?.[1];
if (!version) throw new Error(`No version in the file name ${installer}.`);

const config = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../src-tauri/tauri.conf.json", import.meta.url)),
    "utf8",
  ),
);
// The installer lies next to latest.json in the bucket.
const url = new URL(installer, config.plugins.updater.endpoints[0]).href;

const latest = {
  version,
  notes: `ArkaTasks ${version}`,
  pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": { signature: signature.trim(), url } },
};
writeFileSync(
  join(folder, "latest.json"),
  `${JSON.stringify(latest, null, 2)}\n`,
);
console.log(`latest.json for ${version}: ${url}`);

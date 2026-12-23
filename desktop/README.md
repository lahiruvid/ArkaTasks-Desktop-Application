# ArkaTasks for Windows

The owner web app in a window (Tauri 2), plus the Krossbooking sync. It shows the same
pages as the web app (`frontend/out`). Cleaners keep using the web app on their phone.

## Install

1. Run `ArkaTasks_<version>_x64-setup.exe`. No admin rights needed.
2. Windows SmartScreen warns because the installer is not code-signed: "More info", then
   "Run anyway".
3. First start: enter the Supabase project URL and the publishable key (Supabase, Project
   Settings, API keys). Never the `service_role` key.
4. "Owner sign-in with Google" opens your normal browser and comes back to the app.

Needed once in Supabase:

- Run the newest `supabase/schema.sql` in the SQL Editor. A database that is in use already
  gets the files of `supabase/migrations/` instead, in the order of their names.
- Authentication, URL Configuration, Redirect URLs: add `arkatasks://auth-callback`. The
  "Supabase setup" workflow of the web app's repository replaces that list, so add it again
  after running it.

## What is where

| File in `src-tauri/src` | Job |
| --- | --- |
| `krossbooking.rs` | Krossbooking's address, the cleaning list request and the error messages |
| `krossbooking_window.rs`, `.js` | The Krossbooking window: login, and reading the lists in it |
| `krossbooking_accounts.rs` | The accounts, and one folder of cookies for each |
| `krossbooking_csv.rs`, `krossbooking_beds.rs` | Check and read the list and its beds text |
| `supabase.rs` | The app's sign of life, with the admin's own token |
| `commands.rs` | The only commands the pages may call |
| `auth_link.rs` | `arkatasks://auth-callback` links |
| `config.rs` | Addresses from Settings, kept in `connection.json` |
| `updates.rs`, `telemetry.rs` | Updater, log file and Sentry |

## Krossbooking

Settings, Krossbooking, "Add account" opens Krossbooking's own website in a second window. The
owner logs in there. The app never sees the password; the window keeps its cookies like a
normal browser, until Krossbooking ends the login. Every account has its own folder of cookies
(`krossbooking/<account id>` in the app's data folder), so one login never ends another. The
account of version 1.0.1 has the id `first` and keeps its login in the app's own web data.

`krossbooking_window.js` runs in that window and asks for the CSV of the cleaning page, today
and tomorrow (days in Italy), each time the app opens, once a day while it stays open, and
with "Sync now". It hands the text to Rust
with `kb_list_received`, the only command `capabilities/krossbooking.json` allows there.
Rust checks every column. One day can fail while the other one works. The page then saves places and jobs in the owner's own data
(`app_state` in Supabase), so no extra database table is needed:

- **Place** (`krossbooking-places.ts`): the same room and address, whatever the spaces and
  capital letters. The list's `ID` is a row number and changes every day. Nothing the owner can
  edit is ever changed, and a place that is missing from a list is left alone.
- **Job** (`krossbooking-jobs.ts`): one place and one next check-in. `listed_on` has every day
  whose list has it, and it shows on all of them until it is cleaned (`job-day.ts`). `date` is
  the one day it counts for: cleaners, money and reports.
- **Tomorrow's list changes** (`krossbooking-jobs.ts`): a job that is no longer in it leaves the
  day when nobody is assigned. With a cleaner it stays, marked with `removed_from`. Today's list
  never takes a job away.
- **Check-outs**: a row of the list for a day is a check-out on that day. When the next guests
  arrive on the same day, the job is a "same-day check-in" and comes first, by arrival time.
- **Beds** (`bedProblem` in `job-day.ts`): two people in a double bed, one in a single bed. Red
  until there are enough for the next guests.
- **Places that are there twice** (`duplicate-places.ts`): Properties asks the owner, then
  merges. The copy is archived with `merged_into`, never deleted.
- **Delete permanently** (`delete-permanently.ts`): only an archived place or employee without
  any job. The function `delete_permanently` in the database checks that, for admins only, and
  remembers the id, so a device that was offline cannot bring it back.
- **A failed account** (`krossbooking-sync.ts`): nothing in the places and jobs changes. The
  pop-up and the side menu say so until that account syncs again. A list with only its header
  row is not a failure: "Krossbooking has no cleanings for 24 Dec". The Schedule always shows
  the section "From Krossbooking" and says which of these it is, for each account.

If the list misses places, change the tick boxes `arr`, `dep`, `per` and `emp` in Settings.
They have the same names in the request of Krossbooking's page.

## Release an update

The app reads `latest.json` from the address in `tauri.conf.json` when it opens, and installs
a newer version only if its signature fits `plugins.updater.pubkey`.

Needed once in this repository, Settings, Secrets and variables, Actions: the secrets
`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep the private key out
of the repo. The optional variables are listed in `.github/workflows/release.yml`.

1. Raise `version` in `src-tauri/Cargo.toml` and merge it into `main`. New files in
   `supabase/migrations/` run on the live database before the release.
2. Actions, "Release (Windows)", Run workflow. Download `ArkaTasks-windows` when it is done.
3. Supabase, Storage, public bucket `app-updates`: upload `ArkaTasks_<version>_x64-setup.exe`
   and `ArkaTasks_<version>_x64-setup.exe.sig`.
4. Upload `latest.json` last and replace the old one. From then on, installed apps update when
   they open.

```json
{
  "version": "1.0.3",
  "notes": "ArkaTasks 1.0.3",
  "pub_date": "2026-01-31T10:00:00.000Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "the whole text of the .sig file",
      "url": "https://<project>.supabase.co/storage/v1/object/public/app-updates/ArkaTasks_1.0.3_x64-setup.exe"
    }
  }
}
```

## Build

On Windows with Rust, Node 22 and the Visual Studio C++ build tools:

```
cd frontend && npm ci
cd ../desktop && npm ci
npx tauri build --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

Without `--config` the build also signs the update and needs the private key.

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `KROSSBOOKING_HOTEL_ID` and `SENTRY_DSN` can be set as environment variables; they become the
defaults in the app.

## Test

```
cd desktop/src-tauri
cargo fmt --check && cargo clippy --all-targets -- -D warnings
cargo test
```

End to end, on Linux with WebKitWebDriver, Xvfb, `keyctl` and a local Postgres 16 (the usual
`PG*` variables). It starts the real window against fake servers on 127.0.0.1:

```
cd desktop
npx tauri build --debug --no-bundle --features e2e --config e2e/tauri.e2e.json
dbus-run-session -- keyctl session e2e xvfb-run -a node --test e2e/app.test.mjs
```

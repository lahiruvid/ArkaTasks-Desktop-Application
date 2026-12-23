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
| `krossbooking.rs` | Krossbooking's address, the two requests and the error messages |
| `krossbooking_window.rs`, `.js` | The Krossbooking window: login, and asking for the list and the page of each day |
| `krossbooking_accounts.rs` | The accounts with their operator, and one folder of cookies for each |
| `krossbooking_csv.rs`, `krossbooking_beds.rs` | Check and read the list and its beds text |
| `krossbooking_page.rs` | Read the cleaning page (HTML) and check it against its own totals |
| `krossbooking_departures.rs` | Put list and page together: the rooms to clean |
| `save_files.rs` | Save reports and backups with Windows' own Save dialog |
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

`krossbooking_window.js` runs in that window, today and tomorrow (days in Italy), each time the
app opens, once a day while it stays open, and with "Sync now". For each day it asks for two
things and hands both texts to Rust with `kb_list_received`, the only command
`capabilities/krossbooking.json` allows there:

1. **The list** (CSV): address, next check-in, beds, note and operator of each room. It ignores
   the tick boxes of the cleaning page, so it also has rooms where guests only arrive.
2. **The cleaning page** (HTML): which rooms guests leave (class `rowdep`), how many guests,
   arrivals of the same day (`rowarr`), and Krossbooking's own number of each room.

A room is cleaned when the account's operator is on it in the list **and** guests leave it on the
page. Both must be right, or that day changes nothing and the owner gets the red alert: the page
must show the day that was asked for, every room must have a name and a number, its departures
and guests must add up to its own "Total departures", and it must know the operator. The list
alone never makes a job. One day can fail while the other one works. A room of the list that is
not on the page gets no job, and the Schedule names it.

`src-tauri/fixtures/` has a real page with invented names. When Krossbooking changes its page,
the app refuses it and the log says why ("the cleaning page cannot be read"). Save the new page
there, **replace every real name**, and adjust `krossbooking_page.rs` until the tests pass.

The page then saves places and jobs in the owner's own data (`app_state` in Supabase), so no
extra database table is needed:

- **Place** (`krossbooking-places.ts`): the same account and room number
  (`external_room_id`). A place without a number is found by name and address, whatever the
  spaces and capital letters, and gets its number then. The list's `ID` is a row number and
  changes every day. Nothing the owner can
  edit is ever changed, and a place that is missing from a list is left alone.
- **Job** (`krossbooking-jobs.ts`): one place and one day that guests leave. The next check-in
  can change until then, so it does not decide which job it is. `date` is the day it counts for:
  cleaners, money and reports. Before version 1.0.4 one job could be in the lists of several days
  (`listed_on`); it shows on all of them until it is cleaned (`job-day.ts`).
- **Tomorrow's list changes** (`krossbooking-jobs.ts`): a job that is no longer in it leaves the
  day when nobody is assigned. With a cleaner it stays, marked with `removed_from`. Today's list
  never takes a job away.
- **Check-outs**: when the page has an arrival on the same day, the job is a "same-day check-in" and comes first, by arrival time.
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

## Reports and backups

The window has no downloads: a download link does nothing there. `save-files.ts` hands the file to
`save_files.rs`, and Windows asks where to save it (one folder for several files). The pages have
no access to files: they cannot choose a path, only PDF and JSON are accepted, and "Open PDF"
opens only what was saved last.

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
  "version": "1.0.4",
  "notes": "ArkaTasks 1.0.4",
  "pub_date": "2026-01-31T10:00:00.000Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "the whole text of the .sig file",
      "url": "https://<project>.supabase.co/storage/v1/object/public/app-updates/ArkaTasks_1.0.4_x64-setup.exe"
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

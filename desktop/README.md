# ArkaTasks for Windows

The owner web app in a window (Tauri 2), plus the Krossbooking sync. It shows the same
pages as the web app (`frontend/out`). Cleaners keep using the web app on their phone.

## Install

1. Run `ArkaTasks_<version>_x64-setup.exe`. No admin rights needed.
2. Windows SmartScreen warns because the installer is not code-signed: "More info", then
   "Run anyway".
3. First start: enter the Supabase project URL and the publishable key (Supabase, Project
   Settings, API keys). Never the `service_role` key.
4. "Owner sign-in with Google" opens your normal browser. Its tab says when you are signed in,
   and the app comes to the front.

Needed once in Supabase:

- Run the newest `supabase/schema.sql` in the SQL Editor. A database that is in use already
  gets the files of `supabase/migrations/` instead, in the order of their names.
- Authentication, URL Configuration, Redirect URLs: add these six. The "Supabase setup" workflow
  of the web app's repository replaces that list, so add them again after running it.

  ```
  http://127.0.0.1:4710/auth-callback/*
  http://127.0.0.1:4711/auth-callback/*
  http://127.0.0.1:4712/auth-callback/*
  http://127.0.0.1:4713/auth-callback/*
  http://127.0.0.1:4714/auth-callback/*
  arkatasks://**
  ```

## What is where

| File in `src-tauri/src` | Job |
| --- | --- |
| `browser.rs` | What all windows have in common: they are in English |
| `krossbooking.rs` | Krossbooking's address, the two requests and the error messages |
| `krossbooking_window.rs`, `.js` | The Krossbooking window: login, and asking for the page and the list of each day |
| `krossbooking_accounts.rs` | The accounts, and one folder of cookies for each |
| `krossbooking_page.rs` | Read the cleaning page (HTML) and check it against its own totals |
| `krossbooking_csv.rs`, `krossbooking_beds.rs` | Check and read the list and its beds text |
| `krossbooking_departures.rs` | Put page and list together: the rooms to clean |
| `krossbooking_day.rs` | All of that for one day, step by step |
| `krossbooking_report.rs` | The log lines and Sentry issues of a sync |
| `failed_pages.rs` | Keep a page that the app did not understand, only on this computer |
| `sign_in_server.rs`, `sign_in_page.html` | Where the browser brings the Google sign-in, and what its tab shows |
| `auth_link.rs` | The answer of a sign-in, also from an `arkatasks://` link |
| `save_files.rs` | Save reports and backups with Windows' own Save dialog |
| `supabase.rs` | The app's sign of life, with the admin's own token |
| `commands.rs` | The only commands the pages may call |
| `config.rs` | Addresses from Settings, kept in `connection.json` |
| `updates.rs` | Updater |
| `telemetry.rs` | Log file, Sentry, and what may never go there |

## Google sign-in

Google refuses to sign in inside an app window, so the app opens the normal browser. It listens
on 127.0.0.1, on the first free port of 4710 to 4714, under an address with a random last part,
for one answer and at most five minutes. The answer is a code that only this app can use (PKCE).
The browser tab waits until the app has finished and says how it ended: "You're signed in to
ArkaTasks." or "Sign-in didn't finish." With all five ports taken, the answer comes back through
an `arkatasks://auth-callback` link instead, and the tab cannot say anything.

**Sign out** asks where: on this device or everywhere. "Everywhere" ends every sign-in of that
Google account in Supabase. An app that is open somewhere else closes when its token ends, after
one hour at most with Supabase's normal setting. The copy of the data on that computer stays there.

**Employees.** The Gmail of an admin cannot be the Gmail of an employee: the list
`access_allowlist` has one row for each Gmail, and the admin would lose his (`access-list.ts`).

## Krossbooking

Settings, Krossbooking, "Add account" opens Krossbooking's own website in a second window. The
owner logs in there. The app never sees the password; the window keeps its cookies like a
normal browser, until Krossbooking ends the login. Every account has its own folder of cookies
(`krossbooking/<account id>` in the app's data folder), so one login never ends another. The
account of version 1.0.1 has the id `first` and keeps its login in the app's own web data.

Without a login Krossbooking answers everything with its login page. That page is empty until a
script fills it, so nothing in its text says "login": it is known by what it does not have, rooms
and a date, and by the list that is not there either. Then the owner is asked to log in, and the
window stays open until the cleanings have arrived.

`krossbooking_window.js` runs in that window, today and tomorrow (days in Italy), each time the
app opens, once a day while it stays open, and with "Sync now". For each day it asks for two
things and hands both texts to Rust with `kb_list_received`, the only command
`capabilities/krossbooking.json` allows there:

1. **The cleaning page** (HTML) decides the jobs: every room that guests leave on that day (class
   `rowdep`), when they leave, how many guests, arrivals of the same day (`rowarr`), and
   Krossbooking's own number of the room.
2. **The list** (CSV) adds the address, the next guests, their beds and the note to these jobs. It
   ignores the tick boxes of the cleaning page, so it also has rooms where guests only arrive.

Who is chosen as the operator of a room does not matter: every departure is a job.

The page must be right, or that day changes nothing and the owner gets the red alert: it must show
the day that was asked for, every room must have a name and a number, and its departures and guests
must add up to its own "Total departures". The list alone never makes a job. One day can fail while
the other one works. A room that is only on the page is a job with "Next guests not known yet". A
room that is only in the list gets no job, and the Schedule names it.

Two problems do not stop a day, and the side menu tells the owner about them:

- **The list (CSV) failed.** All cleanings come in from the page, with what an earlier list said
  about them. The next good list fills in the rest.
- **The arrivals of the page differ from its own "Total arrivals".** Then a "same-day" mark can be
  missing.

**Language.** Krossbooking writes in the language of the window, and that was the language of
Windows. `browser.rs` asks for English. Should it be Italian all the same, `krossbooking_csv.rs`
knows the titles of the columns in both languages and `krossbooking_page.rs` the line with the
totals. Everything else on the page is read from classes, numbers and dates.

**Guests.** Most hotels have one number of guests, after the icon of a person. Others count adults
and children apart: each has an icon of its own, and the tooltip of the label lists all of them.

`src-tauri/fixtures/` has a real page in English with invented names. The files that end in `-it`
are not saved from Krossbooking: they were built from its numbers for four days, also with
invented names. The one that ends in `-adults` has the rows of a real page of a hotel that counts
adults and children apart. When Krossbooking changes its page, the app refuses it and the log says
why ("the cleaning page cannot be read"). Save the new page there, **replace every real name**, and
adjust `krossbooking_page.rs` until the tests pass.

The app then saves places and jobs in the owner's own data (`app_state` in Supabase), so no extra
database table is needed:

- **Hotel** (`krossbooking-hotels.ts`): the first part of the address, `demo-hotel` in
  `https://demo-hotel.krossbooking.com`. Places (`external_hotel`) and jobs (`hotel_id`) keep it,
  because it is the same on every computer. The id of an account is not: each computer makes its
  own. The owner's name for a hotel is in `krossbooking_hotels`, for all devices.
- **Place** (`krossbooking-rooms.ts`): the same hotel and room number (`external_room_id`). A
  place without a number is found by name and address, whatever the spaces and capital letters,
  and gets its number then. A room that is only on the page has no address: its name must fit
  exactly one place. The list's `ID` is a row number and changes every day. Nothing the owner can
  edit is ever changed (only an empty address is filled in), and a place that is missing from a
  list is left alone.
- **Places from before version 1.0.6** only have the account. The computer with that account adds
  the hotel to all of them. Not for the account `first`, which many computers have: there a place
  gets the hotel when it is listed and its address fits, or its name when one has no address.
- **Job** (`krossbooking-jobs.ts`): one place and one day that guests leave. The next check-in
  can change until then, so it does not decide which job it is. `date` is the day it counts for:
  cleaners, money and reports. Before version 1.0.4 one job could be in the lists of several days
  (`listed_on`); it shows on all of them until it is cleaned (`job-day.ts`).
- **A cleaning that is gone** (`krossbooking-jobs.ts`, `removed-cleanings.ts`): guests can stay
  longer. A job that is no longer in the list of today or tomorrow leaves the plan, also with a
  cleaner. The side menu says which place, which day and who was planned (`removal`), until the
  owner presses "OK, I know". A cleaning that is done stays, also when only the cleaner has said so
  (`clean_outbox`); when nobody can tell, a job of today with a cleaner waits for the next sync.
  Every computer that syncs the hotel can take a job away. When two logins on one computer open the
  same hotel, each of them only takes away what it has listed itself.
- **Schedule** (`schedule-sections.ts`): one group for each hotel, sorted by name. When the page
  has an arrival on the same day, the job is a "same-day check-in": it has a red label and comes
  first in its group, by arrival time. A closed group is open again on another day.
- **Beds** (`bedProblem` in `job-day.ts`): two people in a double bed, one in a single bed. Red
  until there are enough for the next guests.
- **Places that are there twice** (`duplicate-places.ts`): Properties asks the owner, then
  merges. They are surely one place with the same hotel and room number, or with the same name and
  address. With only the same name he has to tick the place himself, and two rooms of different
  hotels are not offered. The copy is archived with `merged_into`, never deleted. The kept place
  is from Krossbooking when one of the two is, and a sync that finds the copy uses the kept place.
- **Delete permanently** (`delete-permanently.ts`): only an archived place or employee without
  any job. The function `delete_permanently` in the database checks that, for admins only, and
  remembers the id, so a device that was offline cannot bring it back.
- **A failed account** (`krossbooking-sync.ts`): nothing in the places and jobs changes. The
  pop-up and the side menu say so until that account syncs again. A day on which no guests leave
  is not a failure: "Krossbooking has no cleanings for 24 Dec". The Schedule always shows
  the section "From Krossbooking" and says which of these it is, for each account.

**Several computers** can sync the same hotel, and every room is there once. That needs 1.0.6 on
all of them. A computer with an older version adds a room that is only on the page a second time
(Properties then offers to merge them). When it saves something, the hotels' names and the
company's numbers disappear from the cloud, until a computer with the new version is opened and
puts them back.

## The data on several computers

Every computer has the whole data in its own web storage and uploads it to one row (`app_state`).
Before an upload it merges the row with its own copy (`merge-data.ts`): **the newest change of
every single field wins**, whichever computer uploads last. For that a place, an employee, an owner
and the settings keep the time of each field that was changed (`field_times`, `field-times.ts`). A
job has a time for its cleaners (`updated_at`), one for beds and prices (`details_at`) and one for
its note (`notes_at`). This needs 1.0.7 on all of them: an older version does not know these times
and can bring an old price back. What it has saved is without a `data_version`. Then the one time
that it knows, `updated_at`, counts for the details and the note of a job too.

An open app sees what another computer has changed when it opens, when its window comes back to the
front, before it uploads and before a sync.

**Without the internet** (`connection.ts`) the owner sees the plan that is saved on the computer, if
he was signed in there before. Nothing can be changed then: buttons with `onlineOnly` are grey, and
the store refuses to save. A bar above every page says so. The app asks every ten seconds, or as
soon as Windows has a network again. When Supabase answers, the access is checked first, then the
newest data comes in and the plan can be changed. "The server has a problem" means that something
answers, but not Supabase's database (HTTP 5xx, 402, 429).

**Copies.** The computer keeps the newest 50 copies of the data and one of each day for 90 days
(`backup.ts`). Supabase keeps the newest 50 uploads (`app_state_history`, by the trigger
`app_state_history_keep_newest_trg`) and a full backup of each day for 60 days
(`app_full_backups`). Settings, Backups and recovery restores each of them.

## Log file and Sentry

The log file is always there, for the last seven days: `%LOCALAPPDATA%\com.arkatasks.desktop\logs`.
Sentry is on when there is a DSN: the one in Settings, or else the built-in `SENTRY_DSN`. Without
one nothing is sent.

- **Issues.** One for each failure, with the tags `step`, `app_version` and, for Krossbooking,
  `account` and `day`. The rest is under "Rust Tracing Fields": the error, HTTP status, titles of
  the CSV columns, rows read and skipped, and the page's totals next to what was read.

  | `step` | What failed |
  | --- | --- |
  | `login-window` | The Krossbooking window did not open, was closed, or gave no answer |
  | `csv-download`, `csv-read` | The list. The cleanings came in all the same |
  | `page-download`, `page-read`, `totals-check` | The cleaning page |
  | `arrivals-check` | The arrivals on the cleaning page. The cleanings came in all the same |
  | `departures-match` | Putting page and list together |
  | `save-jobs` | Saving places and jobs |
  | `supabase`, `heartbeat`, `sign-in` | Requests to Supabase, the sign of life, Google sign-in |
  | `update-check` | Checking for an update or installing it |
  | `pdf`, `save-file`, `backup` | Reports and backups |
  | `data`, `settings`, `screen`, `replay` | The copy on this computer, settings, a broken screen, the recording |

  A problem of the pages that comes again within half an hour is counted, not sent again
  (`report-problem.ts`).
- **Logs.** All lines of the log file. Every sync has "sync started", "cleanings read" for each
  day, "jobs saved" and "sync ended" with the result, the number of cleanings and the time.
- **Recordings** of the screen (`replay.ts`): every session with an issue, from a minute before
  it, and one in ten of the others. All text, inputs and pictures are hidden before anything
  leaves the page. The page may not reach Sentry itself, so Rust sends them (`send_replay`).

**Failed pages.** When a page or a list could not be used, both are saved as they came in
`logs\failed-pages`, the newest 20 files for at most 30 days. An older page next to them shows what
Krossbooking has changed. They can be about guests, so nothing sends them: ask the owner for the
file.

Never there: passwords, cookies, tokens, keys, emails, phone numbers, guests, rows of the list, the
text of a WhatsApp message, and the name and address of the computer. As a last check,
`telemetry.rs` hides everything in issues and logs that looks like a key, an email or a phone
number, however it is written (`+39 000 000 0099`, `(000) 000-0099`, `wa.me/390000000099`).

## WhatsApp

`day-messages.ts` writes the texts of a day: one for each cleaner, and one list of all places for the
company, without the pay. The list goes only to the owner's number and to the ones in Settings,
Company. The app opens a chat with a `wa.me` link, and the owner presses send in WhatsApp.

Windows and its browsers do nothing with a link of more than about 2,000 characters, and they do
not say so. Such a text is copied instead, and the window asks to paste it (`whatsapp.ts`).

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
  "version": "1.0.8",
  "notes": "ArkaTasks 1.0.8",
  "pub_date": "2026-01-31T10:00:00.000Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "the whole text of the .sig file",
      "url": "https://<project>.supabase.co/storage/v1/object/public/app-updates/ArkaTasks_1.0.8_x64-setup.exe"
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

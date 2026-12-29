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
| `krossbooking_page.rs` | Read the cleaning page (HTML) and compare it with its own totals |
| `krossbooking_csv.rs`, `krossbooking_beds.rs` | Check and read the list and its beds text |
| `krossbooking_departures.rs` | Put page and list together: the rooms to clean |
| `krossbooking_day.rs` | All of that for one day, step by step |
| `krossbooking_report.rs` | The log lines and Sentry issues of a sync |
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

`krossbooking_window.js` runs in that window, today and tomorrow (days in Italy), each time the
app opens, once a day while it stays open, and with "Sync now". When the owner has a phone page
(left menu, Phone QR; see `phone/README.md`), it also syncs every 15 minutes from 8:00 to 19:00 in
Italy. For each day it asks for two
things and hands both texts to Rust with `kb_list_received`, the only command
`capabilities/krossbooking.json` allows there:

1. **The cleaning page** (HTML) decides the jobs: every room that guests leave on that day (class
   `rowdep`), when they leave and how many they are, arrivals of the same day (`rowarr`), and
   Krossbooking's own number of the room.
2. **The list** (CSV) adds the address, the next guests, their beds and the note to these jobs, and
   a time that the page does not have. It ignores the tick boxes of the cleaning page, so it also
   has rooms where guests only arrive.

Who is chosen as the operator of a room does not matter: every departure is a job.

**Every check-out must be there, or that day changes nothing** and the owner gets the red alert: the
page must show the day that was asked for, every room must have a name and a number, and the number
of departures must be the one in its own "Total departures". The list alone never makes a job. One
day can fail while the other one works. A room that is only on the page is a job with "Next guests
not known yet". A room that is only in the list gets no job, and the Schedule names it.

**Everything else is only told**, because the check-outs are right without it:

| What | How the owner sees it |
| --- | --- |
| A number of guests or a time is on the page, and its class is another one. The list does not have it either (`unread` in `krossbooking_departures.rs`) | A red alert in the side menu with the hotel and the class, and a red mark in front of the place in the Schedule. What an earlier sync knew stays |
| The guests or the arrivals are not the page's own totals | The red alert |
| The list failed | A yellow alert |

Many hotels do not give the time of a check-out. That is not a failure: the Schedule says "Out time
not given", without a mark.

**Guests.** Most hotels have one number after the icon `fa-user`. Others count adults and children
apart, with `fa-male` and other icons. There the tooltip of the label has all of them (`2 Adults`,
`1 Children`), so the app adds up its numbers.

**Language.** Krossbooking writes in the language of the window, and that was the language of
Windows. `browser.rs` asks for English. Should it be Italian all the same, `krossbooking_csv.rs`
knows the titles of the columns in both languages and `krossbooking_page.rs` the line with the
totals. Everything else on the page is read from classes, numbers and dates.

`src-tauri/fixtures/` has real pages of three hotels in English with invented names, for up to five
days. `-adults` is a hotel that counts adults and children apart, `-big` one with 48 rooms. The
files that end in `-it` are not saved from Krossbooking: they were built from its numbers for four
days. The tests read every page in that folder. When Krossbooking changes its page, save the new one
there, **replace every real name**, and adjust `krossbooking_page.rs` until the tests pass.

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
- **Tomorrow's list changes** (`krossbooking-jobs.ts`): a job that is no longer in it leaves the
  day when nobody is assigned. With a cleaner it stays, marked with `removed_from`. Today's list
  never takes a job away. Every computer that syncs the hotel can do this. When two logins on one
  computer open the same hotel, each of them only takes away what it has listed itself.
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
  | `csv-download`, `csv-read` | The list |
  | `page-download`, `page-read`, `totals-check` | The cleaning page. `page-read` is also a detail that was not found |
  | `arrivals-check`, `guests-check` | Its other totals. The cleanings came in |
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

Never there: passwords, cookies, tokens, keys, emails, phone numbers, guests, rows of the list, the
text of a WhatsApp message, and the name and address of the computer. As a last check,
`telemetry.rs` hides everything in issues and logs that looks like a key, an email or a phone
number, however it is written (`+39 000 000 0099`, `(000) 000-0099`, `wa.me/390000000099`).

## WhatsApp

`day-messages.ts` writes the texts of a day: one for each cleaner, and one list of all places for the
company. In both, each place has the cleaners first, then the place with its guests, the times when
guests leave and arrive on the same day ("Out 10:00, same-day check-in 15:00"), the beds, the pay and
the note. With "Include emojis" the first two lines start with one. The list goes only to the owner's
number and to the ones in Settings, Company, because it has the pay of everybody.

The app opens a chat, and the owner presses send in WhatsApp. The link goes to `api.whatsapp.com`:
the short `wa.me` sends the browser on to that address and replaces every emoji with a question mark.
WhatsApp's own page in between shows the question marks all the same, but the chat has the emojis.

Windows and its browsers do nothing with a link of more than about 2,000 characters, and they do
not say so. Such a text is copied instead, and the window asks to paste it (`whatsapp.ts`).

## Places PDF

The button "Places PDF" in the Schedule gives the owner all places from Krossbooking on that day before
he assigns anybody. `places-report.ts` takes them from the Schedule, so they are the same ones in the
same order: hotel by hotel, same-day check-ins first. `places-pdf.ts` draws them. A page has the shape
of a phone's screen (100 x 178 mm), so nobody has to zoom: 31 places need one and a half pages.

## Reports and backups

The window has no downloads: a download link does nothing there. `save-files.ts` hands the file to
`save_files.rs`, and Windows asks where to save it (one folder for several files). The pages have
no access to files: they cannot choose a path, only PDF and JSON are accepted, and "Open PDF"
opens only what was saved last.

Every change also makes a copy of all data, to go back to it in Settings, Backups:

- In Supabase (`app_state_history`) a trigger keeps the newest 50. One full backup of each day stays
  for about two months (`app_full_backups`).
- On the computer (IndexedDB, `backup.ts`) the newest 50 stay, the last one of each day for 90 days,
  and the last good one. A change reads only the dates of the copies, never what is inside: otherwise
  every tick would be slower than the one before.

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
dbus-run-session -- keyctl session e2e xvfb-run -a node --test --test-concurrency=1 e2e/*.test.mjs
```

`app.test.mjs` goes through the whole app. `krossbooking.test.mjs` follows the check-outs of three
hotels from the address that the owner types to the Schedule, the PDF and WhatsApp, with the saved
pages.
It needs `npm ci` in `frontend`.

"Tests (Windows)" on GitHub runs them for every pull request on a Windows with Italian settings,
together with everything that a release tests.

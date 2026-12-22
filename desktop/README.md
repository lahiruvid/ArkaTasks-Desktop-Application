# ArkaTasks for Windows

The owner web app in a window (Tauri 2), plus the Krossbooking place sync. It shows the same
pages as the web app (`frontend/out`). Cleaners keep using the web app on their phone.

## Install

1. Run `ArkaTasks_<version>_x64-setup.exe`. No admin rights needed.
2. Windows SmartScreen warns because the installer is not code-signed: "More info", then
   "Run anyway".
3. First start: enter the Supabase project URL and the publishable key (Supabase, Project
   Settings, API keys). Never the `service_role` key.
4. "Owner sign-in with Google" opens your normal browser and comes back to the app.

Needed once in Supabase:

- Run the newest `supabase/schema.sql` in the SQL Editor.
- Authentication, URL Configuration, Redirect URLs: add `arkatasks://auth-callback`. The
  "Supabase setup" workflow of the web app's repository replaces that list, so add it again
  after running it.

## What is where

| File in `src-tauri/src` | Job |
| --- | --- |
| `krossbooking.rs` | The only code that calls Krossbooking |
| `mapping.rs` | A Krossbooking place becomes name, beds and size |
| `sync.rs` | One sync: password, login, places, one database call |
| `supabase.rs` | Calls the `kb_*` functions of `schema.sql` with the admin's own token |
| `credentials.rs` | Passwords in Windows Credential Manager |
| `commands.rs` | The only commands the pages may call |
| `auth_link.rs` | `arkatasks://auth-callback` links |
| `config.rs` | Addresses from Settings, kept in `connection.json` |
| `updates.rs`, `telemetry.rs` | Updater, log file and Sentry |

**Reading places from Krossbooking is not switched on.** Krossbooking has no public API
documentation, and the request that lists places is not confirmed. Logins can be saved and
tested; a sync says that places are not switched on yet. To add it, implement `PlacesCall`
in `krossbooking.rs` and pass it to `HttpKrossbookingClient::new` in `lib.rs`.

**Automatic updates**: the app reads `latest.json` from the address in `tauri.conf.json` and
installs a newer version only if its signature fits `plugins.updater.pubkey`. To publish one,
raise `version`, build with `bundle.createUpdaterArtifacts: true` and the private key in
`TAURI_SIGNING_PRIVATE_KEY`, then upload the installer and `latest.json`. Keep the private key
out of the repo.

## Build

On Windows with Rust, Node 22 and the Visual Studio C++ build tools:

```
cd frontend && npm ci
cd ../desktop && npm ci
npx tauri build
```

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_BACKUP_EMAIL` and
`SENTRY_DSN` can be set as environment variables; they become the defaults in the app.

## Test

```
cd desktop/src-tauri
cargo fmt --check && cargo clippy --all-targets -- -D warnings
ARKATASKS_TEST_DATABASE_URL=postgres://postgres@127.0.0.1/postgres cargo test -- --include-ignored
```

End to end, on Linux with WebKitWebDriver, Xvfb, `keyctl` and a local Postgres 16 (the usual
`PG*` variables). It starts the real window against fake servers on 127.0.0.1:

```
cd desktop
npx tauri build --debug --no-bundle --features e2e --config e2e/tauri.e2e.json
dbus-run-session -- keyctl session e2e xvfb-run -a node --test e2e/app.test.mjs
```

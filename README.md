# ArkaTasks Desktop Application

The ArkaTasks owner app for Windows, built with Tauri 2 (Rust) and Next.js.

| Folder | What it is |
| --- | --- |
| `desktop/` | The Windows app: window, Google sign-in, Krossbooking logins and sync, updater |
| `frontend/` | The pages shown in the window. Copied from the ArkaTasks web app |
| `supabase/` | Database tables and functions (`schema.sql`) and their tests |

How to install, build and test it: [desktop/README.md](desktop/README.md).

Reading places from Krossbooking is not switched on yet, because the request that lists them
is not confirmed. Logins can be saved and tested. Automatic updates are off until a signing
key is set.

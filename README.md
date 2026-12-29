# ArkaTasks Desktop Application

The ArkaTasks owner app for Windows, built with Tauri 2 (Rust) and Next.js.

| Folder | What it is |
| --- | --- |
| `desktop/` | The Windows app: window, Google sign-in, Krossbooking window and sync, updater |
| `frontend/` | The pages shown in the window. Copied from the ArkaTasks web app |
| `phone/` | The website that the owner opens on his iPhone, with alerts. It works without the app |
| `supabase/` | Database tables and functions (`schema.sql`), changes for a database in use (`migrations/`), the functions behind the website and tests |

How to install, build and test it: [desktop/README.md](desktop/README.md).

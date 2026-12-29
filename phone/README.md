# ArkaTasks phone page

The owner opens it on his iPhone: the places that guests leave today, and an alert when a check-in
is added today for one of them. React and Vite, a static site for Cloudflare Pages. It works
without the desktop app. What the owner planned there (his names, beds, cleaners) is shown too.

## How an alert reaches the phone

1. The owner types the login of each hotel on the page. The function `phone` tries it at
   Krossbooking and keeps it encrypted.
2. A timer in the database (`supabase/phone_timer.sql`) wakes the function `phone-check` every 15
   minutes from 8:00 to 19:00 in Italy. It reads the cleaning page of every hotel, with the same
   rules as the desktop app (`supabase/functions/_shared/cleaning-page.ts`).
3. The database compares the page with the one before (`phone_page_save`). A place that guests
   leave today and that has a check-in today which was not there before is an alert. From 17:00 on
   the page of tomorrow is read as well, so that a check-in of the night is told at 8:00.
4. The function sends it to Apple, and Apple to the phone (`public/sw.js`), also when the page is
   closed. What did not arrive is sent again after the next check.

A login that does not work any more is told in the same way. After two wrong logins in a row
nothing tries again until the password is typed again, because Krossbooking could lock the account.
When Krossbooking's firewall refuses the server, one check a day asks again.

## What is secret, and where it is

- **Krossbooking passwords and sessions**: in the database, encrypted with AES-256-GCM. The key is
  a secret of the functions. No answer of the API ever has them, not even encrypted. Whoever has
  full access to the Supabase project can get to both, so keep that login safe.
- **Keys**: `supabase/phone-secrets.env` on the developer's computer (never committed) and Supabase's
  secrets. Without a copy of `PHONE_SEAL_KEY` the owner has to type the passwords again.
- **Who may do what**: every function of the database checks for an admin of `access_allowlist`, or
  for the token of `phone-check`. Nothing uses the service_role key. `verify_jwt` is off, because
  both functions ask the database who is calling.
- **`phone-check` can be called by anybody.** A call brings nothing, gets no answer, and there is
  only a check when one is due.

## Set up

**Before the first use:** confirm how Krossbooking's login page sends a login, see
`supabase/functions/_shared/krossbooking-login.ts`.

1. Copy `.env.example` to `.env` and fill it in.
2. `npm install`, then `npm run setup`. It makes the keys, puts them into Supabase and deploys the
   two functions. It opens the browser once to sign in to Supabase.
3. Supabase, SQL Editor: paste the whole file `supabase/phone-setup.sql` and run it. It adds tables,
   functions and the timer. It changes nothing that is there.
4. Supabase, Authentication, URL Configuration, Redirect URLs: add the address of the page with a
   `/` at the end.
5. `npm run build`, then upload the folder `out` to Cloudflare Pages.
6. Open the page, sign in with Google and add the Krossbooking logins.

An iPhone needs iOS 16.4 or newer, and alerts work only from the home screen.

A new version: `npm run setup` and `npm run build` again. Keys that are there stay.

## When something does not work

- The page says "For your developer: …" next to a login. That is what Krossbooking answered.
- Supabase, Edge Functions, `phone-check`, Logs: one line for each check, without names.
- `SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 5;` shows the timer, and
  `SELECT * FROM net._http_response ORDER BY id DESC LIMIT 5;` what the function answered. 204 is
  good.

## Test

```
npm run lint && npm run format:check && npm test
npm run test:e2e
bash ../supabase/tests/run.sh
cd ../supabase/functions && deno test --allow-read --allow-env tests/
npm run test:whole
```

`test:whole` is the whole way with the real parts: Postgres with pg_cron and pg_net, PostgREST, both
functions and the built page. Only Krossbooking, Google and Apple are played by the test
(`whole/`), so a real iPhone and a real Krossbooking login still have to be tried by hand.
`.github/workflows/phone-tests.yml` shows what it needs.

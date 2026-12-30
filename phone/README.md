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

A login that does not work any more is told in the same way. When Krossbooking refuses it twice in a
row, nothing tries again until the password is typed again, because more tries could lock the
account. When Krossbooking's firewall refuses the server, one check a day asks again.

## Signing in on an iPhone

An app on the home screen opens Google in a window of its own, and the two share no storage. Some
versions of iOS hand the owner back to the app, others leave him in that window. There the page
shows a code (`GoogleWindow` in `src/screens.tsx`): he copies it, closes the window and presses
**Paste the code** in the app. The code works once, for 5 minutes, and only in the app that asked
Google, because only that one has the other half of it (PKCE).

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

**The first "Test and save" is the first login at the real Krossbooking.** Do it before the owner
does, and look at the rest of the way as well:

- Log in to Krossbooking in a browser with the same user, press "Test and save", and reload
  Krossbooking. If that logs the browser out, Krossbooking allows one place at a time. Then the page
  needs a Krossbooking user of its own, or the owner is logged out again and again.
- If Krossbooking asks for a code at each login, the page needs a user without it.

A new version: `npm run setup` and `npm run build` again. Keys that are there stay.

## When something does not work

- The page says "For your developer: …" next to a login. That is what Krossbooking answered. "It had
  to log in again" at every check means that somebody else's login ends the one of the page.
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
`.github/workflows/phone-tests.yml` shows what it needs. On GitHub some browser tests also run in
WebKit, the engine of every browser on an iPhone.

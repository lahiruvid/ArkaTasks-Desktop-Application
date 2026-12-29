# ArkaTasks phone page

The owner opens it on his iPhone: today's places as on the desktop dashboard, and an alert when a
check-in is added today for a place that only had a check-out. React and Vite, a static site for
Cloudflare Pages. It can only read, and press OK on an alert.

## How an alert reaches the phone

1. The desktop app reads Krossbooking every 15 minutes from 8:00 to 19:00 in Italy
   (`syncForPhone` in `frontend/src/lib/krossbooking-sync.ts`). It has to be open, on a computer
   that is awake.
2. A place whose check-in of today was not there before gets `check_in_added_at`
   (`krossbooking-jobs.ts`), and the data is uploaded.
3. The desktop app calls the function `phone-alerts` in Supabase. The database gives out each
   alert once (`phone_alerts_take`), whatever the number of computers. One that did not get
   through is sent again after the next sync. What a sync finds before 8:00 is sent at 8:00.
4. Apple brings it to the phone (`public/sw.js`), also when the page is closed.

Only an admin of `access_allowlist` gets anything: every database function checks that, and the
push function has no rights of its own. It never uses the service_role key.

## Set up

1. **Database.** Supabase, SQL Editor: run `supabase/migrations/20261230_phone_page.sql`.
2. **Keys for the alerts.** `npx web-push generate-vapid-keys` makes two. Supabase, Edge
   Functions, Secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`mailto:` and
   an email address where Apple can reach the developer). Never change them later without need:
   every phone then has to open the page once before it gets alerts again.
3. **Function.** In the folder that has `supabase/`:

   ```
   npx supabase login
   npx supabase functions deploy phone-alerts --use-api --remote=<project ref>
   ```

4. **Google sign-in.** Supabase, Authentication, URL Configuration, Redirect URLs: add the address
   of the page with a `/` at the end.
5. **Page.** Fill in `.env` (see `.env.example`), then:

   ```
   npm install
   npm run build
   ```

   Upload the folder `out` to Cloudflare Pages.
6. **Desktop app** 1.0.9 or newer: left menu, Phone QR. Save the address of the page once. Without
   it the app does nothing for a phone and does not sync by the clock.

An iPhone needs iOS 16.4 or newer, and alerts work only from the home screen.

## Test

```
npm run lint && npm run format:check && npm test
npm run test:e2e
bash ../supabase/tests/run.sh
cd ../supabase/functions/phone-alerts && deno test --allow-net=127.0.0.1 --allow-env --allow-read
```

The browser tests use the real build with Cloudflare's security rules. Supabase, Google and Apple
are faked: only a real iPhone shows that Apple's part works.

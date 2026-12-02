# Afterglow

Your friends. Your spots. One roll.

A phone web app for friend groups. Open the link on any phone, tap **Share → Add to Home Screen**, and it works like an app.

- **Roll:** a shared disposable camera. Everyone shoots into it, and nobody sees anything until it develops.
- **Drops:** notes and photos pinned to a real place. They only open within 50 m.
- **Here Now:** shows when 3 or more of the crew are in the same place.
- **Haunts:** the places your crew keeps going back to, with visit counts.
- **Map:** a radar centred on you, showing drops, haunts and friends.
- **Big screen mode:** the roll on a projector, with a QR code to join and a live develop finale.
- **Accounts without passwords:** your phone stays signed in. Be in several crews and switch between them. To add another phone, tap **Crew → Sign in on another phone** and scan the one-time code.
- **Notifications:** when a roll develops, a friend starts a roll or leaves a drop, someone finds your drop, or the crew gathers somewhere. Live banners while the app is open, and Web Push when it's closed.
- **First run:** a short intro, then location and notifications, then a checklist to get a new crew going.

## Run it

```bash
npm install
npm start        # builds the app, serves on :4000
```

The terminal prints two addresses: one for this computer, and one for phones on the same Wi-Fi.

| Command | What it does |
| --- | --- |
| `npm start` | Build and run |
| `npm run dev` | Hot reload (Vite on :5174, server on :4000) |
| `npm run demo` | Run with the seeded demo crew "The Club" (code `GLOW26`) |
| `npm run demo:reset` | Wipe demo data so the next demo starts fresh |
| `npm run crowd -- 12 30` | Rehearsal: 12 fake guests join at the venue and take 30 photos |
| `npm test` | Server checks: core loop, the seal, drops, demo, accounts, push, Supabase Storage |
| `npm run typecheck` | Type-check server and web |

## Supabase

Without keys, Afterglow runs on an embedded Postgres in `data/` and saves photos to disk. It's the same SQL, so switching over needs no code changes.

1. Create a Supabase project.
2. Copy `.env.example` to `.env` and fill it in:
   - `SUPABASE_DB_URL`: Project Settings → Database → Connection string (URI). The pooler on port 6543 works.
   - `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`: Project Settings → API.
3. Run `npm start`. The schema (`server/schema.sql`) and a private `afterglow` storage bucket are created automatically.

To check against a real Postgres before you switch, run the tests with `TEST_DATABASE_URL` set (each run uses its own throwaway schema):

```bash
docker run -d --rm --name ag-pg -e POSTGRES_PASSWORD=pw -p 55432:5432 postgres:16-alpine
TEST_DATABASE_URL=postgres://postgres:pw@localhost:55432/postgres npm test
```

The service role key stays on the server and is never sent to phones. Row level security is turned on for every table with no policies, so Supabase's public anon key can read nothing.

## Deploy to Vercel

Afterglow runs on Vercel as one serverless function plus the static app (`npm run vercel-build` writes `.vercel/output`). Supabase is required there, since functions have no disk.

Set these environment variables in the Vercel project:

| Variable | Value |
| --- | --- |
| `SUPABASE_DB_URL` | Supabase connection string. Use the **transaction pooler** (port 6543) for serverless. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Project URL and the `sb_secret_…` key |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_JWK`, `VAPID_SUBJECT` | Web Push keys. Generate once with `node scripts/vapid.ts` |

On Vercel, live updates are polled every few seconds instead of streamed, and rolls develop on the next visit after their time. Cookies are marked Secure, and push works because the site is https.

## Security rules the server enforces

- Undeveloped photos are never sent to any phone, including the photographer's own.
- A locked drop's note and photo never leave the server until you're within 50 m (the distance is checked on the server).
- Friends only ever see a rounded distance, never your coordinates. Ghost mode hides even that.
- Each person gets 27 shots per roll, and uploads must be images.
- Leaving a crew deletes your photos and drops. Leaving your last crew deletes your account.
- Sign-in codes work once, expire after 15 minutes, and guessing is rate limited. Sessions are HttpOnly cookies.
- Push messages are end-to-end encrypted to each phone (RFC 8291) and signed with this server's VAPID key. No third-party push service account is needed.

## Phones, location and https

Phone browsers only allow GPS on https pages.

- **On local Wi-Fi (http):** drops and Here Now still work at events. The host taps **Crew → Set venue to here**, and anyone who joins by scanning the big-screen QR code counts as being at the venue.
- **Notifications and the offline app shell** also need https (or `localhost`). On iPhone, push works once Afterglow is added to the Home Screen.
- **For real GPS everywhere:** serve it over https. Either deploy it (any Node host; set `PUBLIC_URL`), or run a tunnel such as `cloudflared tunnel --url http://localhost:4000` and set `PUBLIC_URL` to the https address it prints.

## Demo script (about 4 minutes)

1. Run `npm run demo:reset`, then `npm run demo`. On the laptop, open `http://localhost:4000/#/demo`. This opens big screen mode as Alex, the host.
2. Put the laptop on the projector. The room scans the QR code and joins The Club.
3. Click **Start tonight's roll**. Tell the room to shoot anything. The counter ticks up with a flash for each photo, and nobody sees a thing.
4. Pitch while they shoot. On your phone, show the Map: the drop at Club Room is ready to open for everyone in the room.
5. Click **Develop the roll**. The screen goes darkroom green and everyone's photos develop one by one.

**Before the event:** test on the venue's Wi-Fi (some block phone-to-laptop traffic; a phone hotspot fixes it), plug the laptop in, and run `npm run crowd` once as a rehearsal.

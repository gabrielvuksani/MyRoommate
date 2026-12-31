# myRoommate

An app for people who share a home. Keep track of chores, split bills, share a calendar and chat, all in one place. You can also post a room or look for one.

It runs in the browser and can be added to a phone's home screen.

**Status:** not hosted right now. You can run it yourself with the steps below.

## What it does

- **Chores:** who has what, when it is due and what is overdue. A repeating chore comes back once it is done.
- **Bills:** split evenly, by amount or by percentage. See who owes whom. Rent and other repeating bills add themselves.
- **Calendar:** rent day, visitors and house meetings, once or every week, month or year.
- **Reminders:** a notification before a chore is due or an event starts. One that does not get through is tried again while there is still time.
- **Chat:** messages appear straight away for everyone at home.
- **Room listings:** anyone can browse. You need an account to post.
- **Notifications:** optional, and they work when the app is closed.

People join a household with an invite code. Admins can remove members, change the home's time zone or delete the household. Anyone can delete their own account. The bills and messages they shared stay, marked "Former member".

A home has one time zone, taken from the browser of whoever sets it up. Days, due times and reminders follow it, wherever people are. When an admin changes it, clocks keep what they show: dinner at 7 PM stays at 7 PM.

## Run it

You need Node 22.12 or newer (but not 23) and a new, empty Postgres database. There is no way to bring over data from an older version.

```bash
npm install
cp .env.example .env      # then fill in DATABASE_URL
npm run db:push           # creates the tables
npm run dev               # http://localhost:5000
```

Everything else in `.env.example` is optional while you develop:

| Without | What happens |
|---|---|
| The push keys | No notifications and no reminders. The forms and Settings say so. Set both or none. |
| `RESEND_API_KEY`, `EMAIL_FROM` and `APP_URL` | "Forgot your password?" is not shown. Set all three or none. |
| Supabase | The app does not offer profile photos. Photos of a room are kept in the database. Set both values or none. |

## Put it online

```bash
npm run build
npm start
```

The hosted database needs its tables too. Run `npm run db:push` once with its `DATABASE_URL`, before the first start. It comes with the development packages, so do it from your own machine or before those are removed.

Set `SESSION_SECRET` first, because the app will not start in production without it. Once it is built, it runs without the development packages.

Put exactly one proxy in front that handles HTTPS and passes on `X-Forwarded-For`, as most hosts do by themselves. Sign-in does not work without HTTPS. The limits on tries, such as signing in and signing up, trust the address that the proxy passes on, so nobody should be able to reach the server around it.

If the database is on another machine, add `?sslmode=verify-full` to `DATABASE_URL`. This encrypts the connection and checks the certificate. A database on the same machine needs nothing extra.

Run one copy of the server only. Live updates are kept in its memory, so people on a second copy would miss them.

Pick a host that keeps the server running. Once a minute it adds repeating bills and sends reminders. If the host puts it to sleep, both wait until it wakes up. Missed bills are then added with their own dates. A late reminder is only sent if the chore or event has not started yet.

## Check your changes

```bash
npm run check             # types
npm test                  # runs against an in-memory Postgres
```

The in-memory one handles a single request at a time, so the tests for two people doing something at once are skipped. To run those too, set `TEST_DATABASE_URL` to a Postgres where the tests may create and delete databases of their own.

## How it is put together

| Folder | What is there |
|---|---|
| `client/` | The React app and its service worker |
| `server/` | The Express API, sign-in, live updates, push, email and the timer for bills and reminders |
| `shared/` | The database tables, the rules for what may be sent to the API, and one way to count money and dates |
| `tests/` | Privacy, access between households, accounts, live updates, notifications, repeats, photos, listings, money and dates |

Three rules keep households apart. Every query for household data takes the household id, so a row from another home is never found. Every change says which home was on the screen, and every answer says which home it is about, so nothing typed in one ends up in another and nothing from one shows in another. Other people's details come from one short list of columns in `server/storage.ts`, so a new private column stays private unless someone adds it there.

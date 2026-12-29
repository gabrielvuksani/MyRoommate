# myRoommate

An app for people who share a home. Keep track of chores, split bills, share a calendar and chat, all in one place. You can also post a room or look for one.

It runs in the browser and can be added to a phone's home screen.

**Status:** not hosted right now. You can run it yourself with the steps below.

## What it does

- **Chores:** who has what, when it is due and what is overdue.
- **Bills:** split evenly, by amount or by percentage. See who owes whom.
- **Calendar:** rent day, visitors and house meetings.
- **Chat:** messages appear straight away for everyone at home.
- **Room listings:** anyone can browse. You need an account to post.
- **Notifications:** optional, and they work when the app is closed.

People join a household with an invite code. Admins can remove members or delete the household.

## Run it

You need Node 22.12 or newer (but not 23) and a new, empty Postgres database.

```bash
npm install
cp .env.example .env      # then fill in DATABASE_URL
npm run db:push           # creates the tables
npm run dev               # http://localhost:5000
```

Everything else in `.env.example` is optional while you develop. Without the push keys, notifications are off. Without Supabase, profile photos cannot be saved. Photos of a room are kept in the database.

## Put it online

```bash
npm run build
npm start
```

Set `SESSION_SECRET` first, because the app will not start in production without it. The site must use HTTPS or sign-in will not work.

If the database is on another machine, add `?sslmode=verify-full` to `DATABASE_URL`. This encrypts the connection and checks the certificate. A database on the same machine needs nothing extra.

Run one copy of the server only. Live updates are kept in its memory, so people on a second copy would miss them.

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
| `server/` | The Express API, sign-in, live updates and push |
| `shared/` | The database tables and the rules for what may be sent to the API |
| `tests/` | Privacy, access between households, live updates, notifications, listings, money and dates |

Two rules keep households apart. Every query for household data takes the household id, so a row from another home is never found. Other people's details come from one short list of columns in `server/storage.ts`, so a new private column stays private unless someone adds it there.

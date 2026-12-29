import { randomBytes } from "crypto";
import webpush from "web-push";
import { afterAll, inject, vi } from "vitest";

const keys = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = keys.publicKey;
process.env.VAPID_PRIVATE_KEY = keys.privateKey;

let closeDatabase = async () => {};
afterAll(() => closeDatabase());

// Sessions live in the same database as everything else, like on a real server.
async function sessionStore(pool: any) {
  const [{ default: connectPg }, { default: session }] = await Promise.all([import("connect-pg-simple"), import("express-session")]);
  const PgStore = connectPg(session);
  return () => new PgStore({ pool, tableName: "sessions", pruneSessionInterval: false });
}

// By default the tables live in a Postgres engine in memory. It has one connection,
// so tests for two things happening at once need TEST_DATABASE_URL. Each test file
// makes its own database there and removes it afterwards.
vi.mock("../server/db", async () => {
  const schema = await import("../shared/schema");
  const statements = inject("tables");

  if (process.env.TEST_DATABASE_URL) {
    const { Client, Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const name = `test_${randomBytes(6).toString("hex")}`;
    const admin = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.pathname = `/${name}`;
    const pool = new Pool({ connectionString: url.href });
    for (const statement of statements) await pool.query(statement);
    closeDatabase = async () => {
      await pool.end();
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    };
    return { db: drizzle(pool, { schema }), createSessionStore: await sessionStore(pool) };
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = new PGlite();
  for (const statement of statements) await client.exec(statement);
  return { db: drizzle(client, { schema }), createSessionStore: await sessionStore(client) };
});

import connectPg from "connect-pg-simple";
import { drizzle } from "drizzle-orm/node-postgres";
import session from "express-session";
import { Pool } from "pg";
import * as schema from "@shared/schema";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to a Postgres connection string");
}

// Encryption is up to the connection string, see .env.example.
export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
// An idle connection can drop at any time. The pool opens a new one, so this only needs a line in the log.
pool.on("error", (err) => console.error("A database connection dropped:", err.message));
export const db = drizzle(pool, { schema });

export function createSessionStore(): session.Store {
  const PgStore = connectPg(session);
  // The table comes from shared/schema.ts, like every other table.
  return new PgStore({ pool, tableName: "sessions" });
}

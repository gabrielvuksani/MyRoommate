import connectPg from "connect-pg-simple";
import { drizzle } from "drizzle-orm/node-postgres";
import session from "express-session";
import { Pool } from "pg";
import * as schema from "@shared/schema";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to a Postgres connection string");
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
});
export const db = drizzle(pool, { schema });

export function createSessionStore(): session.Store {
  const PgStore = connectPg(session);
  // The table comes from shared/schema.ts, like every other table.
  return new PgStore({ pool, tableName: "sessions" });
}

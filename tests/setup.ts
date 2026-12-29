import webpush from "web-push";
import { vi } from "vitest";

const keys = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = keys.publicKey;
process.env.VAPID_PRIVATE_KEY = keys.privateKey;

// A real Postgres engine in memory, built from the same schema the app uses.
vi.mock("../server/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { createRequire } = await import("module");
  const { generateDrizzleJson, generateMigration } = createRequire(import.meta.url)("drizzle-kit/api");
  const schema = await import("../shared/schema");

  const client = new PGlite();
  const statements: string[] = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema));
  for (const statement of statements) await client.exec(statement);
  return { db: drizzle(client, { schema }) };
});
